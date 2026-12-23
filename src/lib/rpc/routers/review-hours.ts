import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { markHeldApproval, mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusForResult } from "@/lib/airtable/sync-labels"
import { AuditAction } from "@/lib/audit"
import { lockUserCredit } from "@/lib/currency"
import { Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { getHoursBreakdown, type MakerRecordings } from "@/lib/hours"
import { decisionRecordings } from "@/lib/hours-decision"
import { hackatimeCeilingHours, sessionCeilingHours } from "@/lib/hours-rollup"
import { hasPermission, Permission } from "@/lib/permissions"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { adjustDecidedHours, approvalSigner } from "@/lib/review-hours"
import { composeJustification, signedJustification } from "@/lib/review-platform/justification"
import { getReviewDetail } from "@/lib/review-platform/queries"
import { reviewViewerFor } from "@/lib/review-platform/viewer"
import { withFields } from "@/lib/rows"
import { logGateAudit } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { cuid } from "@/lib/schemas/common"
import { adjustHoursSchema, hoursDecisionSchema } from "@/lib/schemas/review"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

const hoursWrite = writePermissionProcedure(Permission.REVIEW_HOURS)

export const reviewHoursRouter = {
	/**
	 * Re-deflating a decision's journal entries, or its whole-project time, without changing the decision. An approval is re-paid at the new total, its justification is composed again from the new numbers, and the row follows; a return or rejection only keeps the times for the next review. The maker is not messaged.
	 */
	adjustHours: hoursWrite.input(adjustHoursSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const outcome = await adjustDecidedHours(
			input.id,
			context.gate.user,
			input.entries.map(entry => ({
				comments: sanitizeOptional(entry.comments),
				hoursApproved: entry.hoursApproved,
				id: entry.id,
			})),
			{
				asT2: hasPermission(context.gate.roles, Permission.REVIEW_UNIFIED),
				canExceedClaim: hasPermission(context.gate.roles, Permission.MANAGE_CREDIT),
				hackatime: input.hackatime,
				project: input.project ? { hours: input.project.hours, note: sanitize(input.project.note) } : input.project,
			},
		)
		// Only an approval has hours on its row and an account quoting them.
		if (outcome.approvedHours === null) return { approvedHours: null, unrecovered: 0 }

		// The approval's account quotes the hours and each entry's deflation note, so it is written again from them. Only a website approval has one; the reviewer's hand edits to it are replaced, and T2 is where to change the text from here.
		const review = await db.orm.public.SubmissionReview.where({ invalidated: false, submissionId: input.id })
			.orderBy(row => row.createdAt.desc())
			.first()
		let justification: string | undefined
		const signer = await approvalSigner(review, context.gate.user, reviewViewerFor(context.gate).displayName)
		if (review?.justification) {
			const viewer = reviewViewerFor(context.gate)
			const detail = await getReviewDetail(input.id, viewer)
			if (detail) {
				const text = composeJustification({
					approvedAt: parseDbTimestamp(review.createdAt),
					approvedHours: outcome.approvedHours,
					claimedHours: detail.breakdown.journalHoursClaimed + detail.breakdown.hackatimeClaimedHours,
					context: detail.justification,
					entries: detail.entries,
					hackatimeHours: detail.breakdown.hackatimeHours,
					hackatimeLinks: detail.breakdown.hackatimeLinks,
					// A whole-project deflation is accounted for by its own note, which the review keeps as `deflationReason`.
					...(review.projectHours === null ? {} : { hoursJustification: review.deflationReason ?? "", project: true }),
					reviewer: signer.name,
					technicalFeatures: review.technicalFeatures ?? "",
				})
				justification = signedJustification(text, signer.name)
				await db.orm.public.SubmissionReview.where({ id: review.id }).updateFirst({ justification })
			}
		}

		// A held approval's row shows its T1 columns (see `markHeldApproval`), so it takes the new hours and account and keeps `T1 Approved`.
		if (outcome.held)
			after(() =>
				markHeldApproval(outcome.themeProjectId, outcome.phase, {
					approvedHours: outcome.approvedHours,
					deflationReason: review?.deflationReason ?? null,
					justification: justification ?? review?.justification ?? null,
					reason: review?.reason ?? null,
					reviewerEmail: review?.reviewerEmail ?? null,
				}),
			)
		// Same status, note and reviewer as the approval, so the row only picks up the new hours and account.
		else
			after(() =>
				mirrorReviewDecision(
					outcome.themeProjectId,
					outcome.phase,
					reviewStatusForResult(ReviewResult.APPROVED),
					review?.feedback || null,
					signer.email,
					null,
					review?.reason ?? null,
					justification,
				),
			)

		return { approvedHours: outcome.approvedHours, unrecovered: outcome.unrecovered }
	}),
	/**
	 * Approve or deny a batch of entry hours while their phase is in review.
	 *
	 * Batched, because a reviewer approves a whole project's hours in one pass and one request per entry would be a dozen round trips per review. These numbers feed `getHoursBreakdown` and therefore the payout, so the batch is scoped to work actually awaiting review: every entry must belong to a phase that is `in_review`, and another reviewer's live claim refuses the whole batch. Without that, a REVIEW_HOURS holder could rewrite accepted hours on a draft project or after a decision, which a later un-approve/re-approve cycle would then pay against.
	 */
	saveSessionHours: hoursWrite.input(hoursDecisionSchema).handler(async ({ context, input }) => {
		// One decision per entry: a duplicated id would fail the length check below as a phantom NOT_FOUND and apply twice. First occurrence wins.
		const decisions = [...new Map(input.decisions.map(d => [`${d.kind}:${d.id}`, d])).values()]
		const sessionIds = decisions.filter(d => d.kind === "session").map(d => d.id)
		const linkIds = decisions.filter(d => d.kind === "hackatime").map(d => d.id)
		const now = new Date()

		const nowText = formatDbTimestamp(now)
		// Lapse is asked before the transaction, never inside it.
		const coverage = new Map<string, MakerRecordings>()
		if (linkIds.length > 0) {
			const phases = await db.orm.public.HackatimeLink.where(link => link.id.in(linkIds))
				.select("phase", "themeProjectId")
				.all()
			for (const { phase, themeProjectId } of phases) {
				const key = `${themeProjectId}:${phase}`
				if (!coverage.has(key)) coverage.set(key, await decisionRecordings(themeProjectId, phase, { reuse: true }))
			}
		}
		const applied = await db.transaction(async tx => {
			const [sessions, links] = await Promise.all([
				sessionIds.length > 0
					? tx.orm.public.WorkSession.where({ deletedAt: null })
							.where(session => session.id.in(sessionIds))
							.select("hoursApproved", "hoursClaimed", "id", "phase", "themeProjectId")
							.include("themeProject", project => project.select("buildStatus", "designStatus", "userId"))
							.all()
					: [],
				linkIds.length > 0
					? tx.orm.public.HackatimeLink.where(link => link.id.in(linkIds))
							.select("cachedSeconds", "hoursApproved", "id", "phase", "themeProjectId")
							.include("themeProject", project => project.select("buildStatus", "designStatus", "userId"))
							.all()
					: [],
			])

			// All or nothing: a decision naming an entry that is gone is a stale page, not a partial success.
			if (sessions.length !== sessionIds.length || links.length !== linkIds.length)
				throw new HttpError("NOT_FOUND", "One of those entries no longer exists")

			// Approving hours is the other half of the money path, so it needs the same rule the decision route has: nobody rules on their own work.
			const all = [...sessions, ...links].map(row => {
				if (!row.themeProject) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
				return withFields(row, { themeProject: row.themeProject })
			})
			if (all.some(row => row.themeProject.userId === context.gate.user.id))
				throw new HttpError("FORBIDDEN", "You cannot approve hours on your own work")

			// The same per-user credit lock the decision path takes. A decision freezes a total computed from these very rows, so a batch that rewrote them without the lock could change the number a decision is about to freeze. One lock per distinct user, because a batch can span several projects and several people, taken in a fixed order so two batches covering the same people queue behind each other instead of deadlocking.
			const userIds = [...new Set(all.map(row => row.themeProject.userId))].toSorted()
			for (const userId of userIds) await lockUserCredit(tx, userId)

			for (const row of all) {
				const status = statusFor(row.themeProject, row.phase)
				if (status !== PhaseStatus.in_review)
					throw new HttpError("PHASE_LOCKED", "Hours can only be approved while the phase is in review")
			}

			// Reviewer-set hours replace the entry's own figure, so raising one is the same credit decision a decision-level override is – and this route is the other half of that path. A REVIEW_HOURS holder may accept or cut the claim, but only MANAGE_CREDIT may pay above what was logged. The ceiling is the larger of the claim and an approval already on the row, so restating an approved number stays possible.
			if (!hasPermission(context.gate.roles, Permission.MANAGE_CREDIT)) {
				const ceilings = new Map<string, number>()
				for (const row of sessions) ceilings.set(row.id, sessionCeilingHours(row))
				// Tracked seconds are the most a link can reach: the overlap subtraction only ever lowers the computed figure.
				for (const row of links) ceilings.set(row.id, hackatimeCeilingHours(row))
				for (const decision of decisions)
					if (decision.hoursApproved > (ceilings.get(decision.id) ?? 0))
						throw new HttpError(
							"FORBIDDEN",
							"Approving more hours than were logged requires the MANAGE_CREDIT permission",
						)
			}

			// Ari owns its own decisions, but a claim another Half Life reviewer holds is theirs until it expires.
			const pairs = [...new Map(all.map(row => [`${row.themeProjectId}:${row.phase}`, row])).values()]
			const openSubmissions = await tx.orm.public.PhaseSubmission.where({ resolvedAt: null })
				.where(submission =>
					or(
						...pairs.map(row => and(submission.phase.eq(row.phase), submission.themeProjectId.eq(row.themeProjectId))),
					),
				)
				.include("claim", claim => claim.select("expiresAt", "reviewerId"))
				.all()
			const blocked = openSubmissions.some(
				submission =>
					submission.claim
					&& submission.claim.reviewerId !== context.gate.user.id
					&& parseDbTimestamp(submission.claim.expiresAt) > now,
			)
			// A website approval waiting at T2 leaves the phase `in_review` with its submission resolved and its payout frozen. Its hours change only through `adjustHours`, which re-pays the decision.
			const open = new Set(openSubmissions.map(row => `${row.themeProjectId}:${row.phase}`))
			if (pairs.some(row => !open.has(`${row.themeProjectId}:${row.phase}`)))
				throw new HttpError("PHASE_LOCKED", "This phase has already been decided. Adjust the decision's hours instead")
			if (blocked) throw new HttpError("CLAIMED_BY_OTHER", "Another reviewer is deciding this phase right now")

			const changes: { kind: string; id: string; before: number | null; after: number }[] = []

			// The batch read above already holds every row's current figure, so the changes trail reads from it instead of a second query per decision.
			const sessionBefore = new Map(sessions.map(row => [row.id, row.hoursApproved]))
			const linkBefore = new Map(links.map(row => [row.id, row.hoursApproved]))

			// What each link counts as the reviewer sets its hours, read before anything below is written. Unsynced links are left unrecorded, or all of their time would later read as new.
			const claimedAtReview = new Map<string, number>()
			for (const row of links) {
				if (row.cachedSeconds === null || claimedAtReview.has(row.id)) continue
				const { hackatimeLinks } = await getHoursBreakdown(row.themeProjectId, row.phase, {
					client: tx,
					recordings: coverage.get(`${row.themeProjectId}:${row.phase}`),
				})
				for (const link of hackatimeLinks) claimedAtReview.set(link.id, Math.round(link.claimedSeconds))
			}

			for (const decision of decisions)
				if (decision.kind === "session") {
					if (!sessionBefore.has(decision.id)) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
					const before = sessionBefore.get(decision.id) ?? null
					// Conditional on the phase still being in review: a decision or a withdrawal that commits between the checks above and this write makes it match nothing, and the batch rolls back.
					const updated = await tx.orm.public.WorkSession.where({ id: decision.id })
						.where(session =>
							or(
								and(
									session.phase.eq(Phase.DESIGN),
									session.themeProject.some(project => project.designStatus.eq(PhaseStatus.in_review)),
								),
								and(
									session.phase.eq(Phase.BUILD),
									session.themeProject.some(project => project.buildStatus.eq(PhaseStatus.in_review)),
								),
							),
						)
						.updateAndCount({
							hoursApproved: decision.hoursApproved,
							reviewComments: sanitizeOptional(decision.comments),
							reviewedAt: nowText,
							reviewedById: context.gate.user.id,
						})
					if (updated !== 1) throw new HttpError("PHASE_LOCKED", "The phase moved while its hours were approved")
					changes.push({
						after: decision.hoursApproved,
						before,
						id: decision.id,
						kind: "session",
					})
				} else {
					if (!linkBefore.has(decision.id)) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
					const before = linkBefore.get(decision.id) ?? null
					const updated = await tx.orm.public.HackatimeLink.where({ id: decision.id })
						.where(link =>
							or(
								and(
									link.phase.eq(Phase.DESIGN),
									link.themeProject.some(project => project.designStatus.eq(PhaseStatus.in_review)),
								),
								and(
									link.phase.eq(Phase.BUILD),
									link.themeProject.some(project => project.buildStatus.eq(PhaseStatus.in_review)),
								),
							),
						)
						.updateAndCount({
							claimedSecondsAtReview: claimedAtReview.get(decision.id) ?? null,
							hoursApproved: decision.hoursApproved,
							reviewedAt: nowText,
							reviewedById: context.gate.user.id,
						})
					if (updated !== 1) throw new HttpError("PHASE_LOCKED", "The phase moved while its hours were approved")
					changes.push({
						after: decision.hoursApproved,
						before,
						id: decision.id,
						kind: "hackatime",
					})
				}

			return changes
		})

		// No single target: a batch can mix sessions and links across projects, so naming the first change as a WorkSession would misdescribe the rest. The changes themselves are the record.
		await logGateAudit(context.gate, {
			action: AuditAction.REVIEW_APPROVE_HOURS,
			metadata: { changes: applied },
			targetId: null,
			targetType: null,
		})

		return { changes: applied, updated: applied.length }
	}),
}
