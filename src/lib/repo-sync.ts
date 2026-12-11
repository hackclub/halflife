import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { listBom } from "@/lib/bom"
import { sleep } from "@/lib/concurrency"
import { getThemeDef, themeLabel, WARMUP_WEEK_ID } from "@/lib/config/program"
import { projectTierId } from "@/lib/config/tiers"
import { Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { ALL_FORGES } from "@/lib/forge"
import { commitFiles, defaultBranchOf, forgeCredentials, type WrittenFile } from "@/lib/forge-write"
import db from "@/lib/prisma8"
import { parseRepoRef, repoRefFromLink, repoRefToUrl } from "@/lib/repo-ref"
import {
	type BomLineForFile,
	type JournalEntry,
	legacyBomDeletion,
	renderBom,
	renderJournal,
} from "@/lib/repo-sync-files"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * The repo sync: what actually runs when a project's devlogs or parts list need to land in its repository.
 *
 * Three things this module is careful about:
 *
 * 1. **It never blocks the write that asked for it.** A journal entry is saved by the person waiting on it; the commit is scheduled with `after()`, so a slow GitHub never shows up as a slow Save button. `scheduleRepoSync` is the only entry point the writers call.
 *
 * 2. **A burst of writes becomes one commit.** `repoSyncQueuedAt` is stamped by any write that lands while a run is in flight, and the run picks it up and goes again rather than each write starting its own commit. `syncProject` loops until the flag stops moving.
 *
 * 3. **Failure is recorded where a person will see it.** The project's `repoSyncError` is what its page renders; the run row and the audit entry are what staff read.
 *
 * Which forge a repo lives on is read from the repo link, never chosen per project or per user: `repoRefFromLink` resolves the host to a forge, and everything below it – credentials, the branch read, the commit – takes that forge rather than assuming GitHub. The forge side is lib/forge-write; the file contents are lib/repo-sync-files.
 */

/** Debounce: the shortest gap between a write and its commit being started. */
export const SYNC_DEBOUNCE_MS = 2000

/** How long a scheduled run waits for the in-flight one to finish. */
const QUEUE_POLL_MS = 1500

/** Give up waiting for a stuck run; the next write will start a fresh one. */
const QUEUE_MAX_WAIT_MS = 60_000

/**
 * In-process note of which projects currently have a run going.
 *
 * Not a lock – a second process is a second map, and the GitHub ref update is itself guarded, so two runs racing is a lost commit rather than a corrupt repo. This exists to keep one process from stacking runs on the same project, which is the common case (one maker editing one project).
 */
const inFlight = new Set<string>()

/**
 * Ask for this project's repo to be brought up to date, after the current response has gone out. Safe to call from anywhere, including a route's `after()` hook: it never throws and never waits on GitHub.
 */
export async function scheduleRepoSync(themeProjectId: string): Promise<void> {
	// The read is cheap and decides everything: a project with the sync off is the common case, and there is no reason to schedule anything for it. The global switch is checked here too, so a staff kill switch stops new work without waiting for each project row.
	const [project, program] = await Promise.all([
		db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("repoSyncEnabled", "repoSyncQueuedAt")
			.first(),
		db.orm.public.ProgramSettings.whereUnique({ id: "singleton" }).select("repoSyncEnabled").first(),
	])
	if (!project?.repoSyncEnabled || program?.repoSyncEnabled === false) return

	// Stamp the request, then run. The stamp is what a run already in flight reads to know it should go again.
	await db.orm.public.ThemeProject.where({ id: themeProjectId }).update({
		repoSyncQueuedAt: formatDbTimestamp(new Date()),
	})
	if (inFlight.has(themeProjectId)) return

	void (async () => {
		try {
			await runProjectSync(themeProjectId, false)
		} catch (err) {
			console.error(`[repo-sync] unhandled failure for ${themeProjectId}:`, err)
		}
	})()
}

/**
 * Run the sync for one project to completion, draining anything queued while it ran. Resolves when there is nothing left to do, so the `after()` callback that called it is not cut short.
 *
 * `force` is the first write of an enable: it ignores the "is the sync on" gate, because at that instant it is not on yet – it is the commit that decides whether it can be. Everything else cooperates with the gate.
 */
export async function runProjectSync(themeProjectId: string, manual: boolean, force = false): Promise<WrittenFile[]> {
	// Wait out another run on the same project rather than racing it for the ref. One that will not finish is refused outright: falling through would add this marker to a set that already holds it and run a second commit against the same ref, and either run's finally would then clear the marker under the other.
	if (inFlight.has(themeProjectId) && !(await waitForFree(themeProjectId)))
		throw new HttpError("CONFLICT", "A repo sync is already running for this project; try again once it finishes")

	inFlight.add(themeProjectId)
	let written: WrittenFile[] = []
	// A local rather than the parameter: the first pass is the manual one, and every pass after it is an ordinary one.
	let runManual = manual
	try {
		// A loop, not an `if`: a write that lands during this run stamps the queue flag, and the correct response is one more run – not leaving it for a sync that may never come.
		for (let pass = 0; pass < 5; pass++) {
			const queuedAt = await claimQueued(themeProjectId)
			if (queuedAt === null && !runManual && !force) break
			written = await syncOnce(themeProjectId, runManual || pass > 0, force && pass === 0)
			runManual = false
			const stillQueued = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
				.select("repoSyncQueuedAt")
				.first()
			// Anything queued AFTER the claim means another write arrived while this pass ran.
			const queueTime = stillQueued?.repoSyncQueuedAt
			if (queueTime === null || queueTime === undefined) break
			if (queuedAt !== null && queueTime <= formatDbTimestamp(queuedAt)) break
		}
	} finally {
		inFlight.delete(themeProjectId)
	}

	// A write can land between the last queue read and the delete above: it stamps the flag, finds the project still in flight, and returns, so nobody would ever claim it. Claiming here closes that window – and if this run loses the claim to another process, that process is doing the work instead.
	if (await claimQueued(themeProjectId))
		void (async () => {
			try {
				await runProjectSync(themeProjectId, false)
			} catch (err) {
				console.error(`[repo-sync] straggler sync failed for ${themeProjectId}:`, err)
			}
		})()

	return written
}

/**
 * Take the queued flag for this run.
 *
 * Conditional on it still being the value we read, so two runs cannot both claim the same request. Returns the claimed timestamp, or null when there was nothing waiting.
 */
async function claimQueued(themeProjectId: string): Promise<Date | null> {
	const now = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("repoSyncQueuedAt").first()
	const queuedAt = now?.repoSyncQueuedAt ? parseDbTimestamp(now.repoSyncQueuedAt) : null
	if (!queuedAt) return null
	const claimed = await db.orm.public.ThemeProject.where({ id: themeProjectId })
		.where(project => project.repoSyncQueuedAt.eq(formatDbTimestamp(queuedAt)))
		.updateAndCount({ repoSyncQueuedAt: null })
	return claimed > 0 ? queuedAt : null
}

/** Wait for the in-flight run to finish, up to the deadline. True when the project is free, false when the deadline passed with it still running. */
async function waitForFree(themeProjectId: string): Promise<boolean> {
	const deadline = Date.now() + QUEUE_MAX_WAIT_MS
	await sleep(SYNC_DEBOUNCE_MS)
	while (inFlight.has(themeProjectId) && Date.now() < deadline) await sleep(QUEUE_POLL_MS)
	return !inFlight.has(themeProjectId)
}

/** One commit: read the project, render its files, write them. */
async function syncOnce(themeProjectId: string, manual: boolean, force = false): Promise<WrittenFile[]> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.include("user", user => user.select("email", "id"))
		.include("workSessions", sessions =>
			sessions
				.orderBy(session => session.createdAt.asc())
				.select("content", "createdAt", "effectiveDate", "hoursApproved", "hoursClaimed", "id", "phase", "title")
				.where({ deletedAt: null })
				.include("timelapses", timelapse => timelapse.select("externalId", "playbackUrl")),
		)
		.first()
	if (!project?.user) return []

	// Off, or switched off by staff, between the schedule and now. `force` is the first write of an enable, which runs before the switch is set.
	if (!force) {
		if (!project.repoSyncEnabled) return []
		const program = await db.orm.public.ProgramSettings.whereUnique({ id: "singleton" })
			.select("repoSyncEnabled")
			.first()
		if (program?.repoSyncEnabled === false) return []
	}

	// The pinned target is a full URL now, so the forge is inferable from the stored value alone. A row pinned before this change holds a bare `owner/name` with no host, which cannot say which forge it means – that one is resolved against the project's own repo link, the forge the maker was working on when the pin was written.
	const targetRepo = project.repoSyncRepo ?? project.githubRepo
	const pinForge = repoRefFromLink(project.repoSyncRepo)?.forge ?? repoRefFromLink(project.githubRepo)?.forge
	const parsed = targetRepo ? parseRepoRef(targetRepo, pinForge ? { forge: pinForge } : {}) : null
	if (!parsed) {
		await recordFailure(project.id, project.userId, targetRepo ?? "(none)", "No repo is set for this project.", manual)
		return []
	}
	const repo = parsed.fullName
	const { forge } = parsed

	const creds = await forgeCredentials(project.userId, forge)
	if (!creds) {
		await recordFailure(project.id, project.userId, repo, `${forge.label} is not connected.`, manual)
		return []
	}

	const run = await db.orm.public.RepoSyncRun.create({ manual, repo, themeProjectId: project.id })

	try {
		const isWarmup = project.theme === Theme.WARMUP
		const themeDef = getThemeDef(project.theme)
		const weekId = isWarmup ? WARMUP_WEEK_ID : themeDef.designWeek
		const tier = projectTierId(project)

		const meta = {
			description: project.description,
			id: project.id,
			isWarmup,
			repoUrl: project.githubRepo,
			themeLabel: themeLabel(project.theme),
			tier,
			title: project.title || themeLabel(project.theme),
			weekId,
		}

		const entries: JournalEntry[] = project.workSessions.map(s => ({
			content: s.content,
			createdAt: parseDbTimestamp(s.createdAt),
			effectiveDate: s.effectiveDate,
			hoursApproved: s.hoursApproved,
			hoursClaimed: s.hoursClaimed,
			id: s.id,
			phase: s.phase,
			timelapses: s.timelapses.map(t => ({ url: t.playbackUrl })),
			title: s.title,
		}))
		const bom = await listBom(project.id)
		const bomLines: BomLineForFile[] = bom.map(l => ({
			link: l.link,
			name: l.name,
			purpose: l.purpose,
			quantity: l.quantity,
			unitCostUsd: l.unitCostUsd,
			updatedAt: l.updatedAt,
			vendor: l.vendor,
		}))

		const files = [
			renderJournal(meta, entries),
			renderBom(bomLines, project.bomTaxShippingUsd ?? 0),
			// The BOM used to be markdown at BOM.md; the CSV replaces it, and the old file is deleted so a repo never carries both.
			legacyBomDeletion(),
		]

		const branch = await defaultBranchOf(creds, parsed)
		const written = await commitFiles(creds, parsed, branch, files, `Sync ${meta.title} from Half Life`)

		const changed = written.filter(f => !f.unchanged)
		await db.transaction(async tx => {
			await tx.orm.public.RepoSyncRun.where({ id: run.id }).update({
				files: written.map(f => ({ bytes: f.bytes, path: f.path, sha: f.sha, unchanged: f.unchanged })),
				finishedAt: formatDbTimestamp(new Date()),
			})
			await tx.orm.public.ThemeProject.where({ id: project.id }).update({
				repoSyncError: null,
				repoSyncedAt: formatDbTimestamp(new Date()),
			})
		})
		// A run that changed nothing is not a sync worth recording: a retry, or a rebuild with identical content, should not look like activity in the audit log.
		if (changed.length > 0)
			await logAudit({
				action: AuditAction.REPO_SYNC_SUCCESS,
				actorId: null,
				metadata: {
					files: written.map(f => ({ bytes: f.bytes, path: f.path })),
					manual,
					repo,
				},
				targetId: project.id,
				targetType: "ThemeProject",
			})

		return written
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		await recordFailure(project.id, project.userId, repo, message, manual, run.id)
		return []
	}
}

/**
 * Record that a run failed. `repoSyncError` is the only one of these a person sees; the run row and the audit entry are for staff and for the history.
 */
async function recordFailure(
	themeProjectId: string,
	userId: string,
	repo: string,
	message: string,
	manual: boolean,
	runId?: string,
): Promise<void> {
	console.error(`[repo-sync] ${repo} for ${themeProjectId}: ${message}`)
	await db
		.transaction(async tx => {
			if (runId)
				await tx.orm.public.RepoSyncRun.where({ id: runId }).update({
					error: message,
					finishedAt: formatDbTimestamp(new Date()),
				})
			else
				await tx.orm.public.RepoSyncRun.create({
					error: message,
					finishedAt: formatDbTimestamp(new Date()),
					manual,
					repo,
					themeProjectId,
				})
			await tx.orm.public.ThemeProject.where({ id: themeProjectId }).update({ repoSyncError: message })
		})
		.catch(err => console.error("[repo-sync] failed to record failure:", err))

	await logAudit({
		action: AuditAction.REPO_SYNC_FAILURE,
		actorId: null,
		metadata: { error: message, manual, repo, userId },
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
}

/**
 * Turn the sync on for a project: pin the repo, verify the forge can write to it, and do the first commit.
 *
 * Refuses rather than half-applying. Switching the sync on against a repo the caller cannot push to would leave every later write failing with a 403 they cannot fix from the platform, so the first commit is done here and its failure means the setting never takes.
 *
 * `repoUrl` is the full URL of the chosen repo, which is what gets pinned. A URL rather than a slug because the forge then stays inferable from the stored value on its own – the sync later reads the pin without having to remember which service the picker was listing.
 */
export async function enableRepoSync(
	themeProjectId: string,
	userId: string,
	repoUrl: string,
): Promise<{ repo: string; files: WrittenFile[] }> {
	const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId, userId })
		.select("githubRepo", "id")
		.first()
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	const ref = repoRefFromLink(repoUrl)
	if (!ref) throw new HttpError("VALIDATION_FAILED", "Pick a repository to sync to")

	const creds = await forgeCredentials(userId, ref.forge)
	if (!creds) throw new HttpError("FORBIDDEN", `Connect your ${ref.forge.label} account first`)

	const repo = ref.fullName
	// Pin the target and clear any stale error before the first commit, so a failure here is recorded against the project the maker is looking at.
	await db.orm.public.ThemeProject.where({ id: themeProjectId }).update({
		repoSyncError: null,
		repoSyncRepo: repoUrl,
	})

	try {
		const files = await runProjectSync(themeProjectId, true, true)
		const failed = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("repoSyncError").first()
		if (failed?.repoSyncError) throw new HttpError("UNPROCESSABLE", failed.repoSyncError)

		// Only now is it on, and only after a commit succeeded: `repoSyncEnabled` is what the after-write job reads, so setting it before the first write would leave a project that looks synced and is not.
		await db.orm.public.ThemeProject.where({ id: themeProjectId }).update({ repoSyncEnabled: true })
		return { files, repo }
	} catch (err) {
		await db.orm.public.ThemeProject.where({ id: themeProjectId })
			.update({ repoSyncEnabled: false, repoSyncRepo: null })
			.catch(() => undefined)
		throw err
	}
}

/** Switch the sync off. The files already in the repo are left where they are. */
export async function disableRepoSync(themeProjectId: string, userId: string): Promise<void> {
	const updated = await db.orm.public.ThemeProject.where({
		deletedAt: null,
		id: themeProjectId,
		userId,
	}).updateAndCount({
		repoSyncEnabled: false,
		repoSyncError: null,
		repoSyncQueuedAt: null,
	})
	if (updated === 0) throw new HttpError("NOT_FOUND", "Project not found")
}

/** What the project page and settings need to render the control. */
export interface RepoSyncState {
	enabled: boolean
	/** Why the last attempt failed, or null. */
	error: string | null
	/** The forge that repo is on, when one is pinned. */
	forge: string | null
	/** Which forges the caller has linked, by id – a maker may link both. */
	linkedForges: string[]
	/**
	 * The project's own repo link, as the alternative the sync target is measured against. Null when the project has none.
	 */
	projectRepo: string | null
	/** The repo the sync writes to, or null when it is off. */
	repo: string | null
	/** When the last successful run finished, epoch ms. */
	syncedAt: number | null
	/**
	 * Whether the project's link should be moved to the sync target, so the UI can offer to do it in one press. True when the project has no link, or has one that names a different repo; false when they already agree, or when the target is not a repo Half Life can read (a bare slug, a Codeberg URL).
	 */
	syncRepoDiffers: boolean
}

export async function getRepoSyncState(themeProjectId: string, userId: string): Promise<RepoSyncState> {
	const [project, accounts] = await Promise.all([
		db.orm.public.ThemeProject.where({ id: themeProjectId, userId })
			.select("githubRepo", "repoSyncEnabled", "repoSyncError", "repoSyncedAt", "repoSyncRepo")
			.first(),
		db.orm.public.Account.where({ userId })
			.where(account => account.providerId.in(ALL_FORGES.map(f => f.id)))
			.select("accessToken", "providerId")
			.all(),
	])
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	// The pinned target is a URL now; an older row still holds a bare slug, which says nothing about its forge on its own. That one is resolved against the project's own repo link – the same fallback the sync uses – so the UI is handed a URL it can link out to rather than a bare `owner/name`.
	const target = project.repoSyncRepo ?? project.githubRepo
	const fallback = repoRefFromLink(project.githubRepo)?.forge
	const ref = repoRefFromLink(target) ?? (target && fallback ? parseRepoRef(target, { forge: fallback }) : null)

	// The link should point at the repo the sync writes to, so the offer to copy it over appears whenever the two disagree – including when the project has no link at all, which is the common case this exists for (the sync was set up first, and the project details never named a repo). A target that will not parse (a bare slug left by an older row, a Codeberg URL) is not offered: the project's repo field takes any repo URL, but writing a value we cannot even read into it would be a guess dressed as a fix.
	const projectRef = repoRefFromLink(project.githubRepo)
	const differs = Boolean(ref && (!projectRef || projectRef.fullName !== ref.fullName))

	return {
		enabled: project.repoSyncEnabled,
		error: project.repoSyncError,
		forge: ref?.forge.id ?? null,
		linkedForges: accounts.filter(a => a.accessToken).map(a => a.providerId),
		projectRepo: project.githubRepo,
		repo: ref ? repoRefToUrl(ref) : (target ?? null),
		syncedAt: parseNullableTimestamp(project.repoSyncedAt)?.getTime() ?? null,
		syncRepoDiffers: differs,
	}
}
