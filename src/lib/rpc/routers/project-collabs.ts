import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { z } from "zod"
import { AuditAction } from "@/lib/audit"
import { participantProjectTitle, projectDisplayTitle, scheduledWeekFor } from "@/lib/config/program"
import { Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { type Forge, forgeById } from "@/lib/forge"
import { forgeCredentials, listWritableRepos, type WritableRepo } from "@/lib/forge-write"
import {
	fetchProjectSeconds,
	listUserProjects,
	measurePairOverlap,
	phaseWeekWindow,
	refreshLinkCache,
} from "@/lib/hackatime"
import { warmLinkOverlap } from "@/lib/hours"
import { growthSinceReview } from "@/lib/hours-rollup"
import { lockKey } from "@/lib/locks"
import { notifyStaffDispute } from "@/lib/notifications"
import { hidePendingCuts } from "@/lib/pending-cuts"
import { EDITABLE_PHASE_STATUSES, statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { assertWeekStarted, getSubmissionAccess, SUBMISSIONS_CLOSED_MESSAGE } from "@/lib/program"
import { repoRefFromLink } from "@/lib/repo-ref"
import { disableRepoSync, enableRepoSync, getRepoSyncState, runProjectSync } from "@/lib/repo-sync"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import {
	assertNotRateLimited,
	assertPhaseEditable,
	logGateAudit,
	mustFound,
	ownProjectQuery,
} from "@/lib/rpc/router-helpers"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { disputeMessageSchema } from "@/lib/schemas/admin"
import { cuid, idInput, phaseSchema } from "@/lib/schemas/common"
import { disputeSchema, hackatimeLinkSchema, repoSyncSettingsSchema } from "@/lib/schemas/project"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The maker's collaborations on a project: replying to a dispute on a review, linking Hackatime hours, and the repo sync that mirrors journal and parts list into the maker's repo.
 *
 * The transactional guards are the routes' own, moved verbatim: phase re-reads inside the credit/advisory locks, conditional writes, and the sync's inline `scheduleRepoSync` (not deferred – the link must land before the response, as the route awaited it).
 *
 * The maker's dispute reply is rate-limited in-procedure as the route was (every reply pings staff). Repo-sync's POST audits both branches; the forced PUT sync deliberately does not.
 */

const hackatimeProjectsQuery = z
	.object({
		phase: phaseSchema,
		projectId: z.string().min(1).max(64),
	})
	.strict()

export const projectCollabsRouter = {
	/**
	 * Sunset: new disputes are refused, so this throws before any project lookup or write.
	 * Existing disputes are untouched: makers can still reply to them below and reviewers still close or send them back from the review console.
	 * The procedure stays, rather than being deleted, so a client still showing the old form gets this refusal instead of a missing-route error; delete it once no client can reach it.
	 */
	disputeReview: writeProcedure.input(disputeSchema.extend({ id: cuid })).handler(() => {
		throw new HttpError(
			"DISPUTES_CLOSED",
			`Disputes are closed. If you think a review is wrong, open a ticket in #half-life-help: ${HELP_CHANNEL_URL}`,
		)
	}),

	/** The repo sync state, plus the repos the caller can push to on each linked forge. */
	getRepoSync: sessionProcedure.input(idInput).handler(async ({ context, input }) => {
		const state = await getRepoSyncState(input.id, context.gate.user.id)

		// Every linked forge asked at once, in linked order: one slow forge no longer serialises the rest, and the error reported is the first forge's (in linked order), not whichever finished last.
		const settled = await Promise.allSettled(
			state.linkedForges.map(forgeId => {
				const forge = forgeById(forgeId)
				return forge ? listWritableRepos(context.gate.user.id, forge) : Promise.resolve<WritableRepo[]>([])
			}),
		)
		const repos: WritableRepo[] = []
		let reposError: string | null = null
		for (const [index, result] of settled.entries())
			if (result.status === "fulfilled") repos.push(...result.value)
			else
				reposError ??=
					result.reason instanceof Error
						? result.reason.message
						: `${forgeById(state.linkedForges[index] ?? "")?.label ?? "A linked forge"} did not answer.`

		return { ...state, repos, reposError }
	}),

	/**
	 * Link a Hackatime project to a phase, so its tracked hours fold into the week.
	 *
	 * Scoped to the phase's week as extended by any extension the maker was granted. That scoping is what lets one tracked project back both phases of the same project: each link counts only its own week's seconds, and where an extension makes the weeks overlap, the seconds in the shared stretch are measured and taken off BUILD at breakdown time (see `measurePairOverlap`), so they are paid once, as DESIGN. The link is still refused on a second of the maker's projects – build weeks share one window, so the same tracked time would count again there with no phase boundary to measure a pair against – and on the other phase when one of the two has no week to scope to at all, since an all-time total cannot be measured apart.
	 */
	linkHackatimeProject: writeProcedure
		.input(hackatimeLinkSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = await ownProjectQuery(db, context.gate.user.id, input.id)
				.include("user", user => user.select("hackatimeUserId"))
				.first()
			if (!project?.user) throw new HttpError("NOT_FOUND", "Project not found")

			const access = await getSubmissionAccess(context.gate.user.id, input.id)
			if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)

			const scheduledWeek = scheduledWeekFor(project.theme, input.phase)
			if (scheduledWeek < 1)
				throw new HttpError("VALIDATION_FAILED", "This project has no scheduled week to link hours to")
			await assertWeekStarted(scheduledWeek, context.gate.user.id)

			const phaseStatus = statusFor(project, input.phase)
			assertPhaseEditable(
				phaseStatus,
				"This phase is in review, so unsubmit it before linking more hours",
				"This phase has been submitted and decided, so no more hours can be linked",
			)

			if (!project.user.hackatimeUserId)
				throw new HttpError("HACKATIME_NOT_LINKED", "Link your Hackatime account before linking a project to it")

			const samePhase = await db.orm.public.HackatimeLink.where({
				hackatimeProject: input.hackatimeProject,
				phase: input.phase,
				themeProjectId: input.id,
			}).first()
			if (samePhase)
				throw new HttpError(
					"CONFLICT",
					"That Hackatime project is already linked to this phase of this project. Unlink it there first, or link a different Hackatime project.",
				)

			const window = await phaseWeekWindow(project.theme, input.phase, context.gate.user.id, input.id)

			const other = await db.orm.public.HackatimeLink.where({ hackatimeProject: input.hackatimeProject })
				.where(attachment =>
					attachment.themeProject.some(owner =>
						and(owner.deletedAt.isNull(), owner.userId.eq(context.gate.user.id), owner.id.neq(input.id)),
					),
				)
				.include("themeProject", owner => owner.select("theme", "title"))
				.first()
			if (other?.themeProject)
				throw new HttpError(
					"CONFLICT",
					`That Hackatime project is already linked to "${participantProjectTitle(other.themeProject)}". One tracked project can back only one project, because its hours would otherwise count twice. Unlink it there first, or link a different Hackatime project.`,
				)

			const fetched = await fetchProjectSeconds(
				project.user.hackatimeUserId,
				input.hackatimeProject,
				window ?? undefined,
			)
			if (fetched.notFound)
				throw new HttpError(
					"VALIDATION_FAILED",
					`Hackatime has no project named "${input.hackatimeProject}". Check the name on Hackatime and try again.`,
				)

			const link = await db.transaction(async tx => {
				await lockKey(tx, `hackatime-link:${context.gate.user.id}`)

				const current = await tx.orm.public.ThemeProject.whereUnique({ id: input.id })
					.select("buildStatus", "designStatus")
					.first()
				const currentStatus = current ? statusFor(current, input.phase) : undefined
				assertPhaseEditable(
					currentStatus,
					"This phase is in review, so unsubmit it before linking more hours",
					"This phase has been submitted and decided, so no more hours can be linked",
				)

				const duplicate = await tx.orm.public.HackatimeLink.where({
					hackatimeProject: input.hackatimeProject,
					phase: input.phase,
					themeProjectId: input.id,
				}).first()
				if (duplicate)
					throw new HttpError(
						"CONFLICT",
						"That Hackatime project was just linked to this phase of this project. Unlink it there first, or link a different Hackatime project.",
					)

				// The other phase may carry the same tracked project even when the two windows overlap – an
				// extension reaching into the build block makes them – because the shared seconds are measured
				// and taken off BUILD (lib/hours). What still refuses is a phase with no window at all: an
				// all-time total cannot be measured apart. Checked under the lock, like the duplicate above: two
				// concurrent links of one tracked project to DESIGN and BUILD would both pass an unlocked check
				// and both commit.
				const otherPhase = input.phase === Phase.DESIGN ? Phase.BUILD : Phase.DESIGN
				const otherPhaseLink = await tx.orm.public.HackatimeLink.where({
					hackatimeProject: input.hackatimeProject,
					phase: otherPhase,
					themeProjectId: input.id,
				}).first()
				if (otherPhaseLink) {
					const currentWindow = await phaseWeekWindow(project.theme, input.phase, context.gate.user.id, input.id)
					const otherWindow = await phaseWeekWindow(project.theme, otherPhase, context.gate.user.id, input.id)
					if (!currentWindow || !otherWindow)
						throw new HttpError(
							"CONFLICT",
							"That Hackatime project was just linked to the other phase of this project, and one of the two phases has no week to scope its hours to, so the time both phases would count cannot be measured apart. Unlink it there first, or link a different Hackatime project.",
						)
				}

				const clash = await tx.orm.public.HackatimeLink.where({ hackatimeProject: input.hackatimeProject })
					.where(row =>
						row.themeProject.some(owner =>
							and(owner.deletedAt.isNull(), owner.userId.eq(context.gate.user.id), owner.id.neq(input.id)),
						),
					)
					.first()
				if (clash)
					throw new HttpError(
						"CONFLICT",
						"That Hackatime project was just linked to another of your projects. Unlink it there first, or link a different Hackatime project.",
					)

				return tx.orm.public.HackatimeLink.create({
					cachedAt: fetched.stale ? null : formatDbTimestamp(new Date()),
					cachedSeconds: fetched.stale ? null : fetched.seconds,
					hackatimeProject: input.hackatimeProject,
					lastFetchError: fetched.error ?? null,
					phase: input.phase,
					themeProjectId: input.id,
				})
			})

			await logGateAudit(context.gate, {
				action: AuditAction.USER_LINK_HACKATIME,
				metadata: { hackatimeProject: input.hackatimeProject, themeProjectId: input.id },
				targetId: link.id,
				targetType: "HackatimeLink",
			})

			// The warm resolves a twice-linked pair from either side, so linking DESIGN after BUILD measures the
			// BUILD link's shared stretch here as well as the new link's own Lapse overlap.
			after(() =>
				warmLinkOverlap([
					{
						cachedOverlap: null,
						hackatimeProject: link.hackatimeProject,
						id: link.id,
						phase: link.phase,
						themeProjectId: link.themeProjectId,
						userId: project.userId,
					},
				]),
			)

			return { link }
		}),

	/** The links on one project, with their cached totals priced for the panel. */
	listHackatimeLinks: sessionProcedure.input(idInput).handler(async ({ context, input }) => {
		const project = await ownProjectQuery(db, context.gate.user.id, input.id)
			.include("hackatimeLinks")
			.include("submissions", submissions => submissions.select("createdAt", "phase"))
			.include("user", user => user.select("hackatimeUserId"))
			.first()
		if (!project?.user) throw new HttpError("NOT_FOUND", "Project not found")

		// A reviewer's hours stay off the panel until they apply (see `hidePendingCuts`); the link still cannot be removed once a reviewer has set them, which is what `locked` carries.
		const locked = new Set(project.hackatimeLinks.filter(l => l.hoursApproved !== null).map(l => l.id))
		return {
			links: hidePendingCuts(project.hackatimeLinks, () => project).map(l => ({
				cachedAt: l.cachedAt ? parseDbTimestamp(l.cachedAt).toISOString() : null,
				hackatimeProject: l.hackatimeProject,
				hours:
					l.hoursApproved === null
						? (l.cachedSeconds ?? 0) / 3600
						: l.hoursApproved + growthSinceReview(l.claimedSecondsAtReview, l.cachedSeconds ?? 0) / 3600,
				hoursApproved: l.hoursApproved,
				id: l.id,
				lastFetchError: l.lastFetchError,
				locked: locked.has(l.id),
				phase: l.phase,
				// Null is "never synced", which the panel must say rather than price as the 0h above: a failed first sync and a genuinely empty project read identically otherwise.
				trackedSeconds: l.cachedSeconds,
			})),
		}
	}),

	/**
	 * The Hackatime picker options, priced in the same window the link will store.
	 *
	 * The project id is a loose 1–64 string, not a cuid: that was the route's query schema, kept as-is rather than silently tightened.
	 */
	listHackatimeProjects: sessionProcedure.input(hackatimeProjectsQuery).handler(async ({ context, input }) => {
		const user = await db.orm.public.User.whereUnique({ id: context.gate.user.id }).select("hackatimeUserId").first()
		if (!user?.hackatimeUserId) throw new HttpError("HACKATIME_NOT_LINKED", "Link your Hackatime account first")

		const project = mustFound(
			await ownProjectQuery(db, context.gate.user.id, input.projectId).select("theme").first(),
			"Project not found",
		)

		const window = await phaseWeekWindow(project.theme, input.phase, context.gate.user.id, input.projectId)
		const { projects, unavailable } = await listUserProjects(user.hackatimeUserId, window ?? undefined)
		return {
			projects,
			unavailable,
			// The window those prices were counted in, so the picker can say it instead of leaving an out-of-window project looking broken.
			window: window
				? {
						from: new Date(window.fromSeconds * 1000).toISOString(),
						to: new Date(window.toSeconds * 1000).toISOString(),
					}
				: null,
		}
	}),

	/**
	 * Re-read one link's total from Hackatime now, instead of waiting for the scheduled sync.
	 *
	 * Scoped through the link's project like unlink, so another maker's link id cannot be refreshed from here. The refresh itself never throws (a stale read records its error on the link for the panel to show), so the panel reloads and shows the new total or the new failure – either way it is fresher than the wait it replaces.
	 */
	refreshHackatimeLink: writeProcedure
		.input(z.object({ id: cuid, linkId: cuid }).strict())
		.handler(async ({ context, input }) => {
			const link = await db.orm.public.HackatimeLink.where({ id: input.linkId, themeProjectId: input.id })
				.where(hackatimeLink =>
					hackatimeLink.themeProject.some(project =>
						and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id)),
					),
				)
				.include("themeProject", project => project.select("userId"))
				.first()
			if (!link?.themeProject) throw new HttpError("NOT_FOUND", "Link not found")
			const ownerId = link.themeProject.userId

			await refreshLinkCache(link.id)
			after(() =>
				warmLinkOverlap([
					{
						cachedOverlap: link.cachedOverlap,
						hackatimeProject: link.hackatimeProject,
						id: link.id,
						phase: link.phase,
						themeProjectId: link.themeProjectId,
						userId: ownerId,
					},
				]),
			)
			return { refreshed: true }
		}),

	/**
	 * A maker's reply in the thread on their own dispute.
	 *
	 * Scoped through the project so one maker's dispute id cannot be written to from another's session, and rate-limited as the route was: every reply pings staff on Slack. Replies after a reviewer has closed the dispute are accepted too, for late clarification in the thread; they do not reopen it or change its outcome.
	 */
	replyToDispute: writeProcedure
		.input(disputeMessageSchema.extend({ disputeId: cuid, id: cuid }))
		.handler(async ({ context, input }) => {
			assertNotRateLimited(`dispute-message:${context.gate.user.id}`)

			const dispute = await db.orm.public.ReviewDispute.where({ id: input.disputeId })
				.where(d =>
					d.submission.some(sub =>
						sub.themeProject.some(project =>
							and(project.deletedAt.isNull(), project.id.eq(input.id), project.userId.eq(context.gate.user.id)),
						),
					),
				)
				.select("resolvedAt")
				.include("submission", sub =>
					sub.select("id", "phase").include("themeProject", project => project.select("theme", "title")),
				)
				.first()
			if (!dispute?.submission?.themeProject) throw new HttpError("NOT_FOUND", "Dispute not found")
			const submission = { ...dispute.submission, themeProject: dispute.submission.themeProject }

			const message = await db.orm.public.ReviewDisputeMessage.create({
				authorId: context.gate.user.id,
				body: sanitize(input.body),
				disputeId: input.disputeId,
				fromReviewer: false,
			})

			after(() =>
				notifyStaffDispute({
					note: message.body,
					participant: context.gate.user.name ?? context.gate.user.email,
					phase: submission.phase,
					submissionId: submission.id,
					themeProjectId: input.id,
					title: projectDisplayTitle(submission.themeProject),
				}),
			)

			return { id: message.id }
		}),

	/**
	 * Switch the repo sync on or off. Turning it on writes the first commit before the setting takes, so a repo the token cannot push to is refused here rather than failing silently on every entry afterwards.
	 *
	 * When the repo already holds files the sync would replace and did not write, nothing happens and `replaces` names them. The maker agrees by sending the same request with `replace`.
	 */
	setRepoSync: writeProcedure.input(repoSyncSettingsSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		mustFound(await ownProjectQuery(db, context.gate.user.id, input.id).select("id").first(), "Project not found")

		if (!input.enabled) {
			await disableRepoSync(input.id, context.gate.user.id)
			await logGateAudit(context.gate, {
				action: AuditAction.USER_UPDATE_REPO_SYNC,
				metadata: { enabled: false },
				targetId: input.id,
				targetType: "ThemeProject",
			})
			return { ...(await getRepoSyncState(input.id, context.gate.user.id)), replaces: [], synced: false }
		}

		if (!input.repo) throw new HttpError("VALIDATION_FAILED", "Pick a repository to sync to")

		const { files, replaces, repo } = await enableRepoSync(
			input.id,
			context.gate.user.id,
			input.repo,
			input.replace ?? false,
		)
		if (replaces.length > 0)
			return { ...(await getRepoSyncState(input.id, context.gate.user.id)), replaces, synced: false }

		await logGateAudit(context.gate, {
			action: AuditAction.USER_UPDATE_REPO_SYNC,
			metadata: {
				enabled: true,
				files: files.map(f => ({ bytes: f.bytes, path: f.path })),
				replaceAgreed: input.replace ?? false,
				repo,
			},
			targetId: input.id,
			targetType: "ThemeProject",
		})

		return { ...(await getRepoSyncState(input.id, context.gate.user.id)), replaces, synced: files.length > 0 }
	}),

	/** Force a sync now: a different intent from switching it on or off, and (unlike the settings write) it records no audit. */
	syncRepoNow: writeProcedure.input(idInput).handler(async ({ context, input }) => {
		const state = await getRepoSyncState(input.id, context.gate.user.id)
		if (!state.enabled) throw new HttpError("CONFLICT", "Turn the repo sync on first")

		const ref = repoRefFromLink(state.repo)
		const forge: Forge | null = ref?.forge ?? null
		if (!forge) throw new HttpError("UNPROCESSABLE", "The pinned repo is not one Half Life can write to.")
		if (!(await forgeCredentials(context.gate.user.id, forge)))
			throw new HttpError("FORBIDDEN", `Connect your ${forge.label} account first`)

		const files = await runProjectSync(input.id, true)
		const afterState = await getRepoSyncState(input.id, context.gate.user.id)
		if (afterState.error) throw new HttpError("UNPROCESSABLE", afterState.error)

		return { ...afterState, synced: files.length > 0 }
	}),

	/** Unlink a Hackatime project from a phase. */
	unlinkHackatimeProject: writeProcedure
		.input(z.object({ id: cuid, linkId: cuid }).strict())
		.handler(async ({ context, input }) => {
			const link = await db.orm.public.HackatimeLink.where({ id: input.linkId, themeProjectId: input.id })
				.where(hackatimeLink =>
					hackatimeLink.themeProject.some(project =>
						and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id)),
					),
				)
				.include("themeProject", project => project.select("buildStatus", "designStatus"))
				.first()
			if (!link?.themeProject) throw new HttpError("NOT_FOUND", "Link not found")

			const access = await getSubmissionAccess(context.gate.user.id, input.id)
			if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)

			const phaseStatus = statusFor(link.themeProject, link.phase)
			assertPhaseEditable(
				phaseStatus,
				"This phase is in review, so unsubmit it before removing its links",
				"This phase has been submitted and decided, so its links are final",
			)
			if (link.hoursApproved !== null) throw new HttpError("PHASE_LOCKED", "A reviewer has set hours on this link")

			const removed = await db.orm.public.HackatimeLink.where({
				hoursApproved: null,
				id: input.linkId,
				themeProjectId: input.id,
			})
				.where(row =>
					or(
						and(
							row.phase.eq(Phase.DESIGN),
							row.themeProject.some(owner => owner.designStatus.in(EDITABLE_PHASE_STATUSES)),
						),
						and(
							row.phase.eq(Phase.BUILD),
							row.themeProject.some(owner => owner.buildStatus.in(EDITABLE_PHASE_STATUSES)),
						),
					),
				)
				.deleteAndCount()
			if (removed !== 1) throw new HttpError("PHASE_LOCKED", "This phase moved while its link was being removed")

			// Removing the DESIGN link ends the pair: the BUILD sibling's stored shared stretch must go with it,
			// or BUILD stays short seconds DESIGN no longer counts. Re-measuring the sibling does exactly that –
			// with no DESIGN link left it clears the pair (and the Lapse cache taken against the remainder).
			// Best effort, like the warms: the next sync or live read clears it again, and a stale subtraction
			// underpays rather than double-pays in between.
			if (link.phase === Phase.DESIGN) {
				const buildSibling = await db.orm.public.HackatimeLink.where({
					hackatimeProject: link.hackatimeProject,
					phase: Phase.BUILD,
					themeProjectId: input.id,
				})
					.select("id")
					.first()
				if (buildSibling)
					await measurePairOverlap(buildSibling.id).catch(err =>
						console.error("[unlink hackatime] pair clear failed:", err),
					)
			}

			await logGateAudit(context.gate, {
				action: AuditAction.USER_UNLINK_HACKATIME,
				metadata: { hackatimeProject: link.hackatimeProject, themeProjectId: input.id },
				targetId: input.linkId,
				targetType: "HackatimeLink",
			})

			return { ok: true }
		}),
}
