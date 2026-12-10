import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { z } from "zod"
import { mirrorDisputeToYsws } from "@/lib/airtable/dispute-sync"
import { rateLimitedInMemory } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { participantProjectTitle, projectDisplayTitle, scheduledWeekFor } from "@/lib/config/program"
import { Phase, PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { type Forge, forgeById } from "@/lib/forge"
import { forgeCredentials, listWritableRepos, type WritableRepo } from "@/lib/forge-write"
import { fetchProjectSeconds, listUserProjects, phaseWeekWindow, windowsOverlap } from "@/lib/hackatime"
import { warmLinkOverlap } from "@/lib/hours"
import { lockKey } from "@/lib/locks"
import { notifyStaffDispute } from "@/lib/notifications"
import { EDITABLE_PHASE_STATUSES, statusFor } from "@/lib/phase"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { assertWeekStarted, getSubmissionAccess, isPhaseDecided, SUBMISSIONS_CLOSED_MESSAGE } from "@/lib/program"
import { repoRefFromLink } from "@/lib/repo-ref"
import { disableRepoSync, enableRepoSync, getRepoSyncState, runProjectSync } from "@/lib/repo-sync"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { disputeMessageSchema } from "@/lib/schemas/admin"
import { cuid, phaseSchema } from "@/lib/schemas/common"
import { disputeSchema, hackatimeLinkSchema, repoSyncSettingsSchema } from "@/lib/schemas/project"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The maker's collaborations on a project: disputing a review, linking Hackatime hours, and the repo sync that mirrors journal and parts list into the maker's repo.
 *
 * The transactional guards are the routes' own, moved verbatim: phase re-reads inside the credit/advisory locks, conditional writes, the dispute's unique-submission guard, and the sync's inline `scheduleRepoSync` (not deferred – the link must land before the response, as the route awaited it).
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
	 * A maker asking for a second look at a review.
	 *
	 * It changes no state: the phase stays returned or rejected. It records the maker's own words against the submission and puts it in front of staff, so a decision is never silently overridden by a button – and, because `ReviewDispute.submissionId` is unique, neither is the queue flooded.
	 */
	disputeReview: writeProcedure.input(disputeSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { phase } = input
		const note = sanitize(input.note)

		const project = await db.orm.public.ThemeProject.where({
			deletedAt: null,
			id: input.id,
			userId: context.gate.user.id,
		})
			.select("id", "theme", "title")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const submissionId = await db.transaction(async tx => {
			const fresh = await tx.orm.public.ThemeProject.where({
				deletedAt: null,
				id: input.id,
				userId: context.gate.user.id,
			})
				.select("buildStatus", "designStatus")
				.first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")

			const status = statusFor(fresh, phase)
			if (status !== "update_requested" && status !== "rejected")
				throw new HttpError("CONFLICT", "Only a review that asked for changes or rejected the work can be disputed")

			const submission = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId: input.id })
				.where(s => s.resolvedAt.isNotNull())
				.orderBy(s => s.resolvedAt.desc())
				.select("id")
				.first()
			if (!submission) throw new HttpError("NOT_FOUND", "There is no decided submission to dispute")

			try {
				await tx.orm.public.ReviewDispute.create({ note, submissionId: submission.id, userId: context.gate.user.id })
			} catch (err) {
				if (isUniqueViolation(err))
					throw new HttpError("CONFLICT", "You have already asked for a second look at this review")
				throw err
			}

			return submission.id
		})

		await logAudit({
			action: AuditAction.USER_DISPUTE_REVIEW,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { phase, submissionId },
			targetId: input.id,
			targetType: "ThemeProject",
		})

		await mirrorDisputeToYsws(input.id, phase)

		await notifyStaffDispute({
			note,
			participant: context.gate.user.name ?? context.gate.user.email,
			phase,
			submissionId,
			themeProjectId: input.id,
			title: projectDisplayTitle(project),
		})

		return { disputed: true }
	}),

	/** The repo sync state, plus the repos the caller can push to on each linked forge. */
	getRepoSync: sessionProcedure.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		const state = await getRepoSyncState(input.id, context.gate.user.id)

		const repos: WritableRepo[] = []
		let reposError: string | null = null
		for (const forgeId of state.linkedForges) {
			const forge = forgeById(forgeId)
			if (!forge) continue
			try {
				repos.push(...(await listWritableRepos(context.gate.user.id, forge)))
			} catch (err) {
				reposError = err instanceof Error ? err.message : `${forge.label} did not answer.`
			}
		}

		return { ...state, repos, reposError }
	}),

	/**
	 * Link a Hackatime project to a phase, so its tracked hours fold into the week.
	 *
	 * Scoped to the phase's week as extended by any extension the maker was granted. That scoping is what lets one tracked project back both phases of the same project: each link counts only its own week's seconds, so disjoint weeks count nothing twice. The link is still refused on a second of the maker's projects – build weeks share one window, so the same tracked time would count again there – and on the other phase of this project when their windows overlap, which an extension reaching across the design deadline could otherwise cause.
	 */
	linkHackatimeProject: writeProcedure
		.input(hackatimeLinkSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = await db.orm.public.ThemeProject.where({
				deletedAt: null,
				id: input.id,
				userId: context.gate.user.id,
			})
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
			if (phaseStatus === PhaseStatus.in_review)
				throw new HttpError("PHASE_LOCKED", "This phase is in review, so unsubmit it before linking more hours")
			if (isPhaseDecided(phaseStatus))
				throw new HttpError("PHASE_LOCKED", "This phase has been submitted and decided, so no more hours can be linked")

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

			// The other phase may carry the same tracked project, but only when the two links count separate weeks: each caches its own window's seconds, and overlapping windows would pay the shared seconds in both phases. A phase with no window cannot be scoped apart at all, which is the same refusal.
			const otherPhase = input.phase === Phase.DESIGN ? Phase.BUILD : Phase.DESIGN
			const otherPhaseLink = await db.orm.public.HackatimeLink.where({
				hackatimeProject: input.hackatimeProject,
				phase: otherPhase,
				themeProjectId: input.id,
			}).first()
			const window = await phaseWeekWindow(project.theme, input.phase, context.gate.user.id, input.id)
			if (otherPhaseLink) {
				const otherWindow = await phaseWeekWindow(project.theme, otherPhase, context.gate.user.id, input.id)
				if (!window || !otherWindow || windowsOverlap(window, otherWindow))
					throw new HttpError(
						"CONFLICT",
						"That Hackatime project is already linked to the other phase of this project, and the two phases' hours cannot be scoped to separate weeks, so the same tracked time would count twice. Unlink it there first, or link a different Hackatime project.",
					)
			}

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
				if (currentStatus === PhaseStatus.in_review)
					throw new HttpError("PHASE_LOCKED", "This phase is in review, so unsubmit it before linking more hours")
				if (currentStatus && isPhaseDecided(currentStatus))
					throw new HttpError(
						"PHASE_LOCKED",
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

			await logAudit({
				action: AuditAction.USER_LINK_HACKATIME,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: { hackatimeProject: input.hackatimeProject, themeProjectId: input.id },
				targetId: link.id,
				targetType: "HackatimeLink",
			})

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
	listHackatimeLinks: sessionProcedure.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		const project = await db.orm.public.ThemeProject.where({
			deletedAt: null,
			id: input.id,
			userId: context.gate.user.id,
		})
			.include("hackatimeLinks")
			.include("user", user => user.select("hackatimeUserId"))
			.first()
		if (!project?.user) throw new HttpError("NOT_FOUND", "Project not found")

		return {
			links: project.hackatimeLinks.map(l => ({
				cachedAt: l.cachedAt ? parseDbTimestamp(l.cachedAt).toISOString() : null,
				hackatimeProject: l.hackatimeProject,
				hours: l.hoursApproved ?? (l.cachedSeconds ?? 0) / 3600,
				hoursApproved: l.hoursApproved,
				id: l.id,
				lastFetchError: l.lastFetchError,
				phase: l.phase,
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

		const project = await db.orm.public.ThemeProject.where({
			deletedAt: null,
			id: input.projectId,
			userId: context.gate.user.id,
		})
			.select("theme")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const window = await phaseWeekWindow(project.theme, input.phase, context.gate.user.id, input.projectId)
		return { projects: await listUserProjects(user.hackatimeUserId, window ?? undefined) }
	}),

	/**
	 * A maker's reply in the thread on their own dispute.
	 *
	 * Scoped through the project so one maker's dispute id cannot be written to from another's session, and rate-limited as the route was: every reply pings staff on Slack. Replies after a reviewer has closed the dispute are accepted too, for late clarification in the thread; they do not reopen it or change its outcome.
	 */
	replyToDispute: writeProcedure
		.input(disputeMessageSchema.extend({ disputeId: cuid, id: cuid }))
		.handler(async ({ context, input }) => {
			if (rateLimitedInMemory(`dispute-message:${context.gate.user.id}`))
				throw new HttpError("RATE_LIMITED", "Slow down. Try again in a moment")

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
	 */
	setRepoSync: writeProcedure.input(repoSyncSettingsSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const owned = await db.orm.public.ThemeProject.where({
			deletedAt: null,
			id: input.id,
			userId: context.gate.user.id,
		})
			.select("id")
			.first()
		if (!owned) throw new HttpError("NOT_FOUND", "Project not found")

		if (!input.enabled) {
			await disableRepoSync(input.id, context.gate.user.id)
			await logAudit({
				action: AuditAction.USER_UPDATE_REPO_SYNC,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: { enabled: false },
				targetId: input.id,
				targetType: "ThemeProject",
			})
			return getRepoSyncState(input.id, context.gate.user.id)
		}

		if (!input.repo) throw new HttpError("VALIDATION_FAILED", "Pick a repository to sync to")

		const { files, repo } = await enableRepoSync(input.id, context.gate.user.id, input.repo)

		await logAudit({
			action: AuditAction.USER_UPDATE_REPO_SYNC,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: {
				enabled: true,
				files: files.map(f => ({ bytes: f.bytes, path: f.path })),
				repo,
			},
			targetId: input.id,
			targetType: "ThemeProject",
		})

		return { ...(await getRepoSyncState(input.id, context.gate.user.id)), synced: files.length > 0 }
	}),

	/** Force a sync now: a different intent from switching it on or off, and (unlike the settings write) it records no audit. */
	syncRepoNow: writeProcedure.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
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
			if (phaseStatus === PhaseStatus.in_review)
				throw new HttpError("PHASE_LOCKED", "This phase is in review, so unsubmit it before removing its links")
			if (isPhaseDecided(phaseStatus))
				throw new HttpError("PHASE_LOCKED", "This phase has been submitted and decided, so its links are final")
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

			await logAudit({
				action: AuditAction.USER_UNLINK_HACKATIME,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: { hackatimeProject: link.hackatimeProject, themeProjectId: input.id },
				targetId: input.linkId,
				targetType: "HackatimeLink",
			})

			return { ok: true }
		}),
}
