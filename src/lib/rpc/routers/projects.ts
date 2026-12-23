import { and } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { z } from "zod"
import { syncLoopsWeekSubmitted } from "@/lib/airtable/loops"
import { removeSubmissionFromYsws, syncProjectCoverToYsws } from "@/lib/airtable/sync"
import { markProjectCreated, markSubmission, recomputeActiveDays, recomputeWeek } from "@/lib/analytics"
import { AuditAction } from "@/lib/audit"
import { listBom } from "@/lib/bom"
import { bomGapCheck, bomGaps } from "@/lib/bom-gaps"
import { starterProjectsFor } from "@/lib/config/onboarding"
import { scheduledWeekFor, themeForDesignWeek, WARMUP_THEME } from "@/lib/config/program"
import { Phase, PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { identityNeeded } from "@/lib/identity-reminder-needed"
import { lockKey } from "@/lib/locks"
import db from "@/lib/prisma8"
import {
	assertDesignOpen,
	assertWeekStarted,
	changedProjectKeys,
	FROZEN_PHASE_STATUSES,
	getSubmissionAccess,
	ignoresSchedule,
	projectDescriptionLockReason,
	projectEditLockReason,
	SUBMISSIONS_CLOSED_MESSAGE,
} from "@/lib/program"
import { deleteBlockReason } from "@/lib/project-delete"
import { reopenedUntil, reopenProject } from "@/lib/project-reopen"
import { createWarmupProject, ensureThemeProject } from "@/lib/provisioning"
import { checkRepo, type RepoCheck } from "@/lib/repo-checks"
import { getRepoSyncState, scheduleRepoSync } from "@/lib/repo-sync"
import { logGateAudit, mustFound, ownProjectQuery } from "@/lib/rpc/router-helpers"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { boundedText, cuid, idInput, phaseSchema } from "@/lib/schemas/common"
import { projectRepoUrl, projectUpdateSchema, submitSchema, unsubmitSchema } from "@/lib/schemas/project"
import { handInAddressMissing } from "@/lib/shipping-address"
import { trackSideEffect } from "@/lib/side-effects"
import { recomputeStreak } from "@/lib/streak"
import { submitPhase, unsubmitPhase } from "@/lib/submissions"
import { propagateSubmission } from "@/lib/submit-effects"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { requireConfirmedUpload } from "@/lib/uploads/confirmed"
import { isOwnedKey } from "@/lib/uploads/r2"
import { warmupCreationWindow } from "@/lib/warmup"
import { propagateWithdrawal } from "@/lib/withdraw-effects"

/**
 * The trail's own writes: making a project, editing it, handing phases in and back, journal entries, and the warm-up start.
 *
 * Every handler is the route body it replaces, moved verbatim – same locks, same conditional writes, same audits, same `after()` side effects. The project reads (list, detail, session list) stay REST: no browser caller fetches them, the trail snapshot is server-rendered. The session DELETE likewise stays REST for now – it has no browser caller, and a procedure nobody calls is dead surface.
 *
 * Responses the clients ignore are returned as the routes returned them; the two they read (`create`/`createWarmup`'s `{id}`, `linkSyncRepo`'s `{githubRepo}`) are the typed shapes the old mirror schemas parsed by hand. `updateSession` wire-converts its dates to ISO, as the route's JSON did.
 */

const VERIFY_URL = "https://auth.hackclub.com"
const ADDRESSES_URL = "https://auth.hackclub.com/addresses"

/**
 * The address row the sheet shows when a design is handed in with no mailing address on the account. A warning only: parts are posted to that address after approval, so there is time to add it.
 */
const ADDRESS_CHECK: RepoCheck = {
	detail:
		"Parts are posted to the address on your Hack Club account once your design is approved. You can still hand this in, but add one before then.",
	key: "address",
	label: "No mailing address yet",
	link: { href: ADDRESSES_URL, label: "Add an address" },
	status: "warn",
}

/**
 * The identity row the sheet shows when the maker has not cleared Hack Club Auth's check. It is a warning and never blocks: the hand-in goes ahead, and only grants and shop orders wait on the check.
 */
const IDENTITY_CHECK: RepoCheck = {
	detail:
		"You can still hand this in. Grants and shop orders wait until Hack Club Auth has verified you, which can take a while.",
	key: "identity",
	label: "Identity not verified yet",
	link: { href: VERIFY_URL, label: "Verify with Hack Club" },
	status: "warn",
}

const createProjectSchema = z.object({ weekId: z.number().int().min(1).max(10) }).strict()

const createWarmupSchema = z
	.object({
		description: boundedText(4000).optional(),
		githubRepo: projectRepoUrl.nullable().optional(),
		/** DESIGN asks for parts funding; BUILD hands in something already built. */
		phase: phaseSchema,
		requestedTier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
		title: boundedText(120, 1),
	})
	.strict()

/**
 * The project row without its reviewer attribution columns.
 *
 * The IDs name the (often teen) reviewer who decided a phase, and nothing on the maker's side reads them – so no answer may carry them. Mirrors the stripper in the project detail GET route, which stays REST; keep the two in sync with any new reviewer-attribution column.
 */
function withoutReviewerIds<T extends { buildReviewedById: string | null; designReviewedById: string | null }>(
	project: T,
): Omit<T, "buildReviewedById" | "designReviewedById"> {
	const { buildReviewedById: _buildReviewer, designReviewedById: _designReviewer, ...safe } = project
	return safe
}

export const projectsRouter = {
	/**
	 * Create the project for a design week – called when its "create a project" checkpoint is opened, which is the only moment a project row is made (see lib/provisioning). Opening it again returns the same row.
	 */
	create: writeProcedure.input(createProjectSchema).handler(async ({ context, input }) => {
		const theme = themeForDesignWeek(input.weekId)
		if (!theme) throw new HttpError("VALIDATION_FAILED", "That week does not start a project")
		await assertWeekStarted(input.weekId, context.gate.user.id)

		// A week whose project was wiped after a rejection reopens for its new one until the design deadline. Nothing reopens it once the deadline has passed, which is what `assertDesignOpen` refuses.
		const reopened = await reopenedUntil(context.gate.user.id, input.weekId)
		if (reopened) await assertDesignOpen()

		const project = await ensureThemeProject(context.gate.user.id, theme)
		if (reopened) {
			await reopenProject(project.id, reopened)
			await logGateAudit(context.gate, {
				action: AuditAction.USER_UPDATE_PROJECT,
				metadata: { reopenedUntil: reopened.toISOString(), week: input.weekId },
				targetId: project.id,
				targetType: "ThemeProject",
			})
		}
		return { id: project.id }
	}),

	/**
	 * Start a warm-up project: any hardware idea, before week 1 opens.
	 *
	 * A maker may start several – warm-up rows are exempt from the one-per-theme index – and none of them takes one of the five season slots. How many is capped, though: a warm-up handed in as a design is approved like any other and carries a real parts grant, so the number of them is the number of grants.
	 */
	createWarmup: writeProcedure.input(createWarmupSchema).handler(async ({ context, input }) => {
		const window = await warmupCreationWindow()
		if (!window.open && !(await ignoresSchedule(context.gate.user.id)))
			throw new HttpError("CONFLICT", `Warm-up projects closed ${window.closesOn}.`)

		const project = await createWarmupProject({
			description: input.description?.trim() || null,
			githubRepo: input.githubRepo ?? null,
			requestedTier: input.requestedTier,
			title: input.title,
			userId: context.gate.user.id,
			warmupPhase: input.phase === "BUILD" ? Phase.BUILD : Phase.DESIGN,
		})

		after(() => markProjectCreated(project.id, context.gate.user.id))
		after(() =>
			logGateAudit(context.gate, {
				action: AuditAction.USER_UPDATE_PROJECT,
				metadata: { created: WARMUP_THEME.slug, phase: input.phase, requestedTier: input.requestedTier },
				targetId: project.id,
				targetType: "ThemeProject",
			}),
		)

		return { id: project.id }
	}),

	/**
	 * Delete a project: a soft delete, so the row and its record stay for audit and every read that filters on `deletedAt` stops seeing it. What may be deleted is `deleteBlockReason`'s call, shared with the page.
	 */
	deleteProject: writeProcedure.input(idInput).handler(async ({ context, input }) => {
		const project = await ownProjectQuery(db, context.gate.user.id, input.id)
			.select("buildStatus", "designStatus", "grantEmittedAt", "id", "theme", "title")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const blocked = await deleteBlockReason({
			...project,
			grantEmittedAt: project.grantEmittedAt ? parseDbTimestamp(project.grantEmittedAt) : null,
		})
		if (blocked) throw new HttpError("PHASE_LOCKED", blocked)

		const weeks = await db.orm.public.WorkSession.where({ deletedAt: null, themeProjectId: input.id })
			.distinct("weekNumber")
			.select("weekNumber")
			.all()

		const submissions = await db.orm.public.PhaseSubmission.where({ themeProjectId: input.id })
			.select("phase", "scheduledWeek")
			.all()
		const submittedPhases = [...new Set(submissions.map(submission => submission.phase))]
		const submittedWeeks = [
			...new Set(
				submissions.map(submission => submission.scheduledWeek ?? scheduledWeekFor(project.theme, submission.phase)),
			),
		].filter(week => week >= 1 && week <= 10)

		const deleted = await db.transaction(async tx => {
			// The lock `createSession` holds, so an entry being saved is either swept up with the project or refused.
			await lockKey(tx, `journal:${context.gate.user.id}`)
			const fresh = await tx.orm.public.ThemeProject.where({
				deletedAt: null,
				id: input.id,
				userId: context.gate.user.id,
			})
				.select("buildStatus", "designStatus", "grantEmittedAt", "id")
				.first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
			const stillBlocked = await deleteBlockReason(
				{
					...fresh,
					grantEmittedAt: fresh.grantEmittedAt ? parseDbTimestamp(fresh.grantEmittedAt) : null,
				},
				tx,
			)
			if (stillBlocked) throw new HttpError("PHASE_LOCKED", stillBlocked)

			const nowText = formatDbTimestamp(new Date())
			const count = await tx.orm.public.ThemeProject.where({ deletedAt: null, id: input.id })
				.where(row =>
					and(
						row.buildStatus.notIn([PhaseStatus.in_review, PhaseStatus.approved]),
						row.designStatus.notIn([PhaseStatus.in_review, PhaseStatus.approved]),
					),
				)
				.updateAndCount({ deletedAt: nowText, deletedById: context.gate.user.id })
			if (count > 0) {
				await tx.orm.public.WorkSession.where({ deletedAt: null, themeProjectId: input.id }).updateAll({
					deletedAt: nowText,
				})
				await recomputeStreak(tx, context.gate.user.id)
			}
			return count > 0
		})
		if (!deleted) throw new HttpError("PHASE_LOCKED", "This project just changed. Reload and try again")

		await logGateAudit(context.gate, {
			action: AuditAction.USER_DELETE_PROJECT,
			metadata: {
				rejected: project.designStatus === PhaseStatus.rejected || project.buildStatus === PhaseStatus.rejected,
				theme: project.theme,
				title: project.title,
			},
			targetId: input.id,
			targetType: "ThemeProject",
		})

		after(async () => {
			for (const phase of submittedPhases)
				await trackSideEffect(
					"airtable",
					{
						actorEmail: context.gate.user.email,
						actorId: context.gate.user.id,
						metadata: { phase, removed: true },
						targetId: input.id,
						targetType: "ThemeProject",
					},
					() => removeSubmissionFromYsws(input.id, phase),
				)
		})

		after(async () => {
			for (const week of submittedWeeks)
				try {
					await syncLoopsWeekSubmitted(context.gate.user.id, week)
				} catch (err) {
					console.error("[delete] loops submitted tick failed:", err)
				}
		})

		// Deferred: the delete is committed, so a recompute failure must not answer 500 for it (a retry would only meet NOT_FOUND).
		after(async () => {
			for (const { weekNumber } of weeks)
				try {
					await recomputeWeek(context.gate.user.id, weekNumber)
				} catch (err) {
					console.error(`[delete] recompute week ${weekNumber} failed:`, err)
				}
			try {
				await recomputeActiveDays(context.gate.user.id)
			} catch (err) {
				console.error("[delete] recompute active days failed:", err)
			}
		})

		return { ok: true }
	}),

	/**
	 * Point a project's repo link at the repo its sync writes to, in one press.
	 *
	 * The URL written is taken from the sync's own stored target server-side, never from the client, so a caller cannot use it to point their project at a repo of their choosing. Refused for the same reasons a repo edit is refused anywhere else: submissions closed, or a phase in review.
	 */
	linkSyncRepo: writeProcedure.input(idInput).handler(async ({ context, input }) => {
		const project = await ownProjectQuery(db, context.gate.user.id, input.id)
			.select("buildStatus", "designStatus", "githubRepo", "id")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const state = await getRepoSyncState(input.id, context.gate.user.id)
		if (!state.syncRepoDiffers || !state.repo) throw new HttpError("CONFLICT", "There is no different repo to link to.")
		const syncRepo = state.repo

		const access = await getSubmissionAccess(context.gate.user.id, input.id)
		if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
		if (project.designStatus === PhaseStatus.in_review || project.buildStatus === PhaseStatus.in_review)
			throw new HttpError("PHASE_LOCKED", "A phase is in review, so unsubmit before editing")

		const claimed = await ownProjectQuery(db, context.gate.user.id, input.id)
			.where(row =>
				and(
					row.buildStatus.notIn([PhaseStatus.in_review, PhaseStatus.approved]),
					row.designStatus.notIn([PhaseStatus.in_review, PhaseStatus.approved]),
				),
			)
			.where({ githubRepo: project.githubRepo })
			.updateAndCount({ githubRepo: syncRepo })
		if (claimed === 0) throw new HttpError("PHASE_LOCKED", "This project just changed. Reload and try again")

		await logGateAudit(context.gate, {
			action: AuditAction.USER_UPDATE_PROJECT,
			metadata: {
				after: { githubRepo: syncRepo },
				before: { githubRepo: project.githubRepo },
				via: "link-sync-repo",
			},
			targetId: input.id,
			targetType: "ThemeProject",
		})

		await scheduleRepoSync(input.id)

		return { githubRepo: syncRepo }
	}),

	/**
	 * The repo checks for one of the caller's projects, for the submit sheet.
	 *
	 * Advisory only: the submit procedure runs the same checks itself before it lets a phase through, so nothing here is an authorisation. A read, and only a read.
	 */
	preflight: sessionProcedure
		.input(idInput.extend({ phase: phaseSchema.optional() }))
		.handler(async ({ context, input }) => {
			const project = await ownProjectQuery(db, context.gate.user.id, input.id)
				.select("artifactLinks", "description", "designStatus", "githubRepo", "theme")
				.first()
			if (!project) throw new HttpError("NOT_FOUND", "Project not found")

			// The phase being handed in, when the caller knows it (the submit sheet does; the project page's read-only checks ask after the design, as they always have).
			const checks = await checkRepo(project.githubRepo, project.theme, {
				artifactLinks: project.artifactLinks,
				description: project.description,
				phase: input.phase ?? Phase.DESIGN,
			})
			const address =
				project.designStatus !== PhaseStatus.approved && (await handInAddressMissing(context.gate.user.id))
					? [ADDRESS_CHECK]
					: []
			const bomGap = bomGapCheck(bomGaps(await listBom(input.id)))
			const parts = bomGap ? [bomGap] : []
			const identity = (await identityNeeded(context.gate.user.id)) ? [IDENTITY_CHECK] : []
			return { ...checks, checks: [...checks.checks, ...address, ...parts, ...identity] }
		}),

	/**
	 * Hand a phase in for review.
	 *
	 * Server first: the submit checks run server-side and can refuse, and a week shown as handed in that then quietly reopens on the next refresh is worse than a sheet that says what is wrong.
	 */
	submit: writeProcedure.input(submitSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const submission = await submitPhase(
			context.gate.user.id,
			input.id,
			input.phase,
			sanitizeOptional(input.notes),
			input.attachmentKeys,
			input.demoVideoKey ?? null,
			input.partialFundingAccepted,
			input.fundingDeclined,
			input.noMicrocontroller,
			{
				changesSinceLast: sanitizeOptional(input.changesSinceLast),
				extraNotes: sanitizeOptional(input.extraNotes),
				failureHowToFix: sanitizeOptional(input.failureHowToFix),
				failureWhatBroke: sanitizeOptional(input.failureWhatBroke),
			},
		)

		await markSubmission(context.gate.user.id)

		await logGateAudit(context.gate, {
			action: AuditAction.USER_SUBMIT_PHASE,
			metadata: {
				phase: input.phase,
				submissionId: submission.id,
				...(submission.partialFundingAccepted
					? { fundingCapUsd: submission.fundingCapUsd, requestedBomUsd: submission.requestedBomUsd }
					: {}),
				...(submission.fundingDeclined ? { fundingDeclined: true } : {}),
				...(submission.noMicrocontroller ? { noMicrocontroller: true } : {}),
			},
			targetId: input.id,
			targetType: "ThemeProject",
		})

		propagateSubmission(context.gate.user, context.gate.user.id, input.id, input.phase, submission.scheduledWeek)

		return { submission }
	}),

	/** Take a handed-in week back out of review. */
	unsubmit: writeProcedure.input(unsubmitSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		await unsubmitPhase(context.gate.user.id, input.id, input.phase)

		await logGateAudit(context.gate, {
			action: AuditAction.USER_UNSUBMIT_PHASE,
			metadata: { phase: input.phase },
			targetId: input.id,
			targetType: "ThemeProject",
		})

		propagateWithdrawal(context.gate.user, context.gate.user.id, input.id, input.phase)

		return { ok: true }
	}),

	/**
	 * Edit a project: its details, repo link, tier ask, starter and cover.
	 *
	 * The locks are the route's own: a cover-only patch stays editable after hand-in; everything else is held to the submission window and the phase locks, and the write is conditional on the statuses just read.
	 */
	update: writeProcedure.input(projectUpdateSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { id, ...data } = input

		if (Object.keys(data).length === 0) throw new HttpError("VALIDATION_FAILED", "Nothing to change")

		const project = mustFound(await ownProjectQuery(db, context.gate.user.id, id).first(), "Project not found")

		const changing = changedProjectKeys(project, data)
		if (changing.length === 0) return { project: withoutReviewerIds(project) }

		const coverOnly = changing.length === 1 && data.coverImageKey !== undefined

		const access = await getSubmissionAccess(context.gate.user.id, id)
		if (!access.open && !coverOnly) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)

		if (
			!coverOnly
			&& (project.designStatus === PhaseStatus.draft || project.designStatus === PhaseStatus.update_requested)
		)
			await assertDesignOpen(id)

		if (!coverOnly && (project.designStatus === PhaseStatus.in_review || project.buildStatus === PhaseStatus.in_review))
			throw new HttpError("PHASE_LOCKED", "A phase is in review, so unsubmit before editing")

		if (data.starterProjectId) {
			const offered = starterProjectsFor(project.theme)
			if (!offered.some(p => p.id === data.starterProjectId))
				throw new HttpError("VALIDATION_FAILED", "That is not one of this week's starter projects")
		}
		const starterAfter = data.starterProjectId === undefined ? project.starterProjectId : data.starterProjectId

		if (data.requestedTier !== undefined && data.requestedTier !== project.requestedTier) {
			if (project.designStatus === PhaseStatus.approved)
				throw new HttpError("PHASE_LOCKED", "The design week is approved, so the tier is final")
			if (starterAfter !== null && data.requestedTier !== 1)
				throw new HttpError("VALIDATION_FAILED", "Starter projects are fixed to tier 1")
		}

		const editLock = projectEditLockReason(project)
		const descriptionOnly =
			editLock !== null
			&& changing.length === 1
			&& data.description !== undefined
			&& projectDescriptionLockReason(project) === null
		if (editLock && !descriptionOnly && !coverOnly) throw new HttpError("PHASE_LOCKED", editLock)

		if (data.starterProjectId && (data.requestedTier ?? project.requestedTier) !== 1)
			throw new HttpError("VALIDATION_FAILED", "Starter projects are fixed to tier 1")

		if (
			data.coverImageKey
			&& (!isOwnedKey(context.gate.user.id, data.coverImageKey) || !data.coverImageKey.startsWith("covers/"))
		)
			throw new HttpError("VALIDATION_FAILED", "Upload the cover image first")
		if (data.coverImageKey) await requireConfirmedUpload(context.gate.user.id, data.coverImageKey, ["covers"])

		const updated = await db.transaction(async tx => {
			const claimed = await tx.orm.public.ThemeProject.where({ deletedAt: null, id, userId: context.gate.user.id })
				.where(row =>
					descriptionOnly || coverOnly
						? and(row.buildStatus.eq(project.buildStatus), row.designStatus.eq(project.designStatus))
						: and(row.buildStatus.notIn(FROZEN_PHASE_STATUSES), row.designStatus.notIn(FROZEN_PHASE_STATUSES)),
				)
				.updateAndCount({
					...(data.title === undefined ? {} : { title: sanitize(data.title) }),
					...(data.description === undefined ? {} : { description: sanitizeOptional(data.description) }),
					...(data.githubRepo === undefined ? {} : { githubRepo: data.githubRepo }),
					...(changing.includes("requestedTier") && data.requestedTier !== undefined
						? { requestedTier: data.requestedTier }
						: {}),
					...(data.starterProjectId === undefined ? {} : { starterProjectId: data.starterProjectId }),
					...(data.coverImageKey === undefined ? {} : { coverImageKey: data.coverImageKey }),
					...(data.artifactLinks === undefined
						? {}
						: {
								artifactLinks: data.artifactLinks.map(l => ({
									label: sanitize(l.label),
									url: l.url,
								})),
							}),
				})
			if (claimed !== 1) return null
			return tx.orm.public.ThemeProject.whereUnique({ id }).first()
		})
		if (!updated) throw new HttpError("PHASE_LOCKED", "This project just changed. Reload and try again")

		await markProjectCreated(id, context.gate.user.id)

		await logGateAudit(context.gate, {
			action: AuditAction.USER_UPDATE_PROJECT,
			metadata: {
				after: { githubRepo: updated.githubRepo, starterProjectId: updated.starterProjectId, title: updated.title },
				before: { githubRepo: project.githubRepo, starterProjectId: project.starterProjectId, title: project.title },
			},
			targetId: id,
			targetType: "ThemeProject",
		})

		if (data.coverImageKey !== undefined)
			after(async () => {
				await trackSideEffect(
					"airtable",
					{
						actorEmail: context.gate.user.email,
						actorId: context.gate.user.id,
						metadata: { coverImageKey: data.coverImageKey },
						targetId: id,
						targetType: "ThemeProject",
					},
					() => syncProjectCoverToYsws(id),
				)
			})

		return { project: withoutReviewerIds(updated) }
	}),
}
