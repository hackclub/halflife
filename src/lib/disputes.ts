import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { mirrorDisputeToYsws } from "@/lib/airtable/dispute-sync"
import { mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusFor } from "@/lib/airtable/sync-labels"
import { AuditAction, logAudit } from "@/lib/audit"
import { lockUserCredit } from "@/lib/currency"
import { Phase, PhaseStatus, ReviewDisputeOutcome, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { notifyReviewOutcome } from "@/lib/notifications"
import db from "@/lib/prisma8"
import { reopenInTransaction } from "@/lib/review-reversal"
import { formatDbTimestamp } from "@/lib/time"

/**
 * A maker's second look, resolved by a reviewer.
 *
 * The dispute itself changes no state (see `ReviewDispute`): it records the maker's words and opens a thread. These actions are how a reviewer closes it – leave the decision standing, agree it was wrong and send the hand-in back for a fresh review, return a rejection for changes when the work is fixable, or close it as superseded when the phase has already moved on (resubmitted, in review again, or approved on a later hand-in) and neither ending still applies.
 */

/**
 * Neither the maker who filed the dispute nor – unless the decider is an admin – the reviewer whose decision it questions may settle it.
 *
 * `REVIEW_SUBMISSIONS` is held by every reviewer, so without this a reviewer could resolve a dispute about their own decision, or a maker who is also a reviewer could close their own.
 * An admin is exempt from the second half because an admin may already override anyone's decision, including their own, and without the exemption a dispute about the only admin's decision could never be settled at all.
 * The first half holds for admins too: settling a dispute you filed about your own project would be ruling in your own favour, which the decision override also refuses.
 * The check runs before either ending writes anything, and either ending still writes the audit row naming who settled it.
 */
async function assertUninvolved(disputeId: string, deciderId: string, isAdmin = false): Promise<void> {
	const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: disputeId })
		.select("submissionId", "userId")
		.first()
	if (!dispute) throw new HttpError("NOT_FOUND", "Dispute not found")
	if (dispute.userId === deciderId) throw new HttpError("FORBIDDEN", "You cannot settle your own dispute")
	const decided = await db.orm.public.SubmissionReview.where({
		reviewerId: deciderId,
		submissionId: dispute.submissionId,
	})
		.select("id")
		.first()
	if (!isAdmin && decided) throw new HttpError("FORBIDDEN", "You cannot settle a dispute about your own decision")
}

/** The phase a dispute is about, and the project it belongs to, for finding its Airtable row. */
async function disputedPhase(disputeId: string): Promise<{ phase: Phase; themeProjectId: string }> {
	const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: disputeId })
		.select("id")
		.include("submission", submission => submission.select("phase", "themeProjectId"))
		.first()
	if (!dispute?.submission) throw new HttpError("NOT_FOUND", "Dispute not found")
	return dispute.submission
}

/**
 * Close a dispute without moving the phase: with the decision left standing (`stood`, the default), or as `superseded` when the phase has already moved on since that decision – resubmitted and in review again, approved on a later hand-in, or back to draft – so there is no standing decision to leave in place and nothing to send back. Changes no state beyond the dispute and its Airtable mark either way.
 *
 * Superseded is refused while the phase still carries the disputed decision (`update_requested`/`rejected`, the two statuses `sendDisputedPhaseBack` accepts): those disputes end as stood or upheld, and recording superseded there would lose which of the two a reviewer chose.
 */
export async function closeDispute(
	disputeId: string,
	reviewerId: string,
	reviewerEmail: string | null,
	isAdmin = false,
	outcome: "stood" | "superseded" = ReviewDisputeOutcome.stood,
): Promise<void> {
	await assertUninvolved(disputeId, reviewerId, isAdmin)
	if (outcome === ReviewDisputeOutcome.superseded) {
		const { phase, themeProjectId } = await disputedPhase(disputeId)
		const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("buildStatus", "designStatus")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")
		const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
		if (status === PhaseStatus.update_requested || status === PhaseStatus.rejected)
			throw new HttpError(
				"CONFLICT",
				"This phase still carries the disputed decision, so it cannot be closed as superseded",
			)
	}
	const closed = await db.orm.public.ReviewDispute.where({ id: disputeId })
		.where(dispute => dispute.resolvedAt.isNull())
		.updateAndCount({
			outcome,
			resolvedAt: formatDbTimestamp(new Date()),
			resolvedById: reviewerId,
		})
	if (closed === 0) throw new HttpError("CONFLICT", "That dispute is already resolved")

	await logAudit({
		action: AuditAction.ADMIN_RESOLVE_DISPUTE,
		actorEmail: reviewerEmail,
		actorId: reviewerId,
		metadata: { outcome },
		targetId: disputeId,
		targetType: "ReviewDispute",
	})

	const { phase, themeProjectId } = await disputedPhase(disputeId)
	await mirrorDisputeToYsws(themeProjectId, phase)
}

/**
 * T2 approved this phase, so every dispute still open on it is about a decision that no longer stands: close each one as superseded, by the system (a null resolver, which the audit trail reads as "system"), never by the admin who sent the approval on.
 * Scoped to this phase: a dispute on the other phase still questions a decision that stands, so it stays open for a reviewer.
 * Conditional closes, so a retried T2 save finds none left open and a dispute settled meanwhile is skipped rather than erroring the send.
 */
export async function supersedeOpenDisputesOnApproval(themeProjectId: string, phase: Phase): Promise<number> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.select("buildStatus", "designStatus")
		.first()
	if (!project) return 0
	const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
	if (status !== PhaseStatus.approved) return 0

	const open = await db.orm.public.ReviewDispute.where({ resolvedAt: null })
		.where(dispute => dispute.resolvedAt.isNull())
		.where(dispute => dispute.submission.some(sub => and(sub.themeProjectId.eq(themeProjectId), sub.phase.eq(phase))))
		.select("id")
		.all()

	let superseded = 0
	for (const dispute of open) {
		const closed = await db.orm.public.ReviewDispute.where({ id: dispute.id })
			.where(row => row.resolvedAt.isNull())
			.updateAndCount({
				outcome: ReviewDisputeOutcome.superseded,
				resolvedAt: formatDbTimestamp(new Date()),
				resolvedById: null,
			})
		if (closed === 0) continue
		superseded++
		await logAudit({
			action: AuditAction.ADMIN_RESOLVE_DISPUTE,
			actorId: null,
			metadata: { automatic: true, outcome: ReviewDisputeOutcome.superseded, phase },
			targetId: dispute.id,
			targetType: "ReviewDispute",
		})
	}
	if (superseded > 0) await mirrorDisputeToYsws(themeProjectId, phase)
	return superseded
}

/**
 * Agree with a dispute and send the hand-in back for a fresh review.
 *
 * The phase returns to review, the reviews behind the disputed decision are invalidated, and the hand-in is back in the review queue for a fresh decision. Only the state change and its audit row are awaited; the Airtable mirror and the send are best-effort after it, because the phase is already back in review and a mirror or send that fails is written to the audit log (`AIRTABLE_SYNC_FAILURE` or `NOTIFICATION_FAILURE`) rather than retried.
 *
 * Refused once the phase has moved on: a decision that has since been re-reviewed or a maker who has resubmitted leaves nothing coherent to send back.
 */
export async function sendDisputedPhaseBack(
	disputeId: string,
	reviewerId: string,
	reviewerEmail: string | null,
	isAdmin = false,
): Promise<void> {
	const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: disputeId })
		.select("id", "resolvedAt", "userId")
		.include("submission", sub => sub.select("id", "phase", "themeProjectId"))
		.first()
	if (!dispute?.submission) throw new HttpError("NOT_FOUND", "Dispute not found")
	if (dispute.resolvedAt) throw new HttpError("CONFLICT", "That dispute is already resolved")
	await assertUninvolved(disputeId, reviewerId, isAdmin)

	const { submission } = dispute
	const { phase, themeProjectId } = submission

	await db.transaction(async tx => {
		// The maker's credit lock, first: journal and BOM writes take it before re-checking the phase status this
		// transaction is about to move back to `in_review`, so holding it serializes the send-back against a write
		// that read the phase as still decided and would otherwise land inside the reopened review.
		await lockUserCredit(tx, dispute.userId)

		const project = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("buildStatus", "designStatus")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
		if (status !== PhaseStatus.update_requested && status !== PhaseStatus.rejected)
			throw new HttpError("CONFLICT", "This phase has moved on since the decision that was disputed")

		// The disputed decision must still be the one standing on the phase: once the maker resubmits, this dispute is about history and has nothing to send back.
		const latest = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.orderBy(row => row.createdAt.desc())
			.select("id")
			.first()
		if (!latest || latest.id !== submission.id)
			throw new HttpError("CONFLICT", "The maker has resubmitted since, so there is nothing to send back")

		await tx.orm.public.SubmissionReview.where({ invalidated: false })
			.where(review =>
				review.submission.some(candidate =>
					and(candidate.phase.eq(phase), candidate.themeProjectId.eq(themeProjectId)),
				),
			)
			// The disputed hand-in's reviews, and any approval left standing on an earlier one; earlier returns stay as history.
			.where(review => or(review.result.eq(ReviewResult.APPROVED), review.submissionId.eq(submission.id)))
			.updateAll({ invalidated: true, invalidatedAt: formatDbTimestamp(new Date()) })
		await tx.orm.public.PhaseSubmission.where({ id: submission.id }).updateFirst({
			resolvedAt: null,
			resolvedResult: null,
		})
		await tx.orm.public.ThemeProject.where({ id: themeProjectId }).updateFirst(
			phase === Phase.DESIGN ? { designStatus: PhaseStatus.in_review } : { buildStatus: PhaseStatus.in_review },
		)

		const nowText = formatDbTimestamp(new Date())
		const closed = await tx.orm.public.ReviewDispute.where({ id: disputeId })
			.where(d => d.resolvedAt.isNull())
			.updateAndCount({ outcome: ReviewDisputeOutcome.upheld, resolvedAt: nowText, resolvedById: reviewerId })
		if (closed === 0) throw new HttpError("CONFLICT", "That dispute is already resolved")
	})

	await logAudit({
		action: AuditAction.ADMIN_RESOLVE_DISPUTE,
		actorEmail: reviewerEmail,
		actorId: reviewerId,
		metadata: { outcome: ReviewDisputeOutcome.upheld, phase },
		targetId: disputeId,
		targetType: "ReviewDispute",
	})

	// The row follows the phase back to review; Loops triggers on decisions, so Pending Review sends nothing. The reviewer's justification is cleared with the decision it belonged to.
	await mirrorReviewDecision(themeProjectId, phase, reviewStatusFor(PhaseStatus.in_review), null, null, null, null)
	await mirrorDisputeToYsws(themeProjectId, phase)
}

/**
 * Agree a rejection was fixable and return the phase for changes, instead of sending the same work back for a fresh review.
 *
 * This is the admin reopen (`reopenInTransaction`, as the decision override runs it) inside the dispute's own transaction: the phase goes from `rejected` to `update_requested` with the reviewer's reason as its review comment and a week to act on it, and the maker is told it was returned, exactly as a reviewer's return tells them. Unlike `sendDisputedPhaseBack` the disputed hand-in keeps its resolution and reviews: the rejection remains that hand-in's history, and the next hand-in is a resubmission judged on its own. The dispute closes as `returned`.
 *
 * Refused unless the phase is still `rejected` on the disputed hand-in: an `update_requested` phase has already been returned, and a phase that has moved on any further is a superseded dispute, not a returnable one.
 */
export async function returnDisputedPhaseForChanges(
	disputeId: string,
	reviewerId: string,
	reviewerEmail: string | null,
	reason: string,
	isAdmin = false,
): Promise<void> {
	const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: disputeId })
		.select("id", "resolvedAt", "userId")
		.include("submission", sub => sub.select("id", "phase", "themeProjectId"))
		.first()
	if (!dispute?.submission) throw new HttpError("NOT_FOUND", "Dispute not found")
	if (dispute.resolvedAt) throw new HttpError("CONFLICT", "That dispute is already resolved")
	await assertUninvolved(disputeId, reviewerId, isAdmin)

	const { submission } = dispute
	const { phase, themeProjectId } = submission

	await db.transaction(async tx => {
		// The maker's credit lock first, as in `sendDisputedPhaseBack`: the status this transaction moves off `rejected` is re-read under it, serialized against writes that read the phase as still rejected.
		await lockUserCredit(tx, dispute.userId)

		const project = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("buildStatus", "designStatus")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
		if (status !== PhaseStatus.rejected)
			throw new HttpError("CONFLICT", "Only a rejected phase can be returned for changes from a dispute")

		// The disputed hand-in must still be the latest one: once the maker resubmits, this dispute is about history and has nothing to return.
		const latest = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.orderBy(row => row.createdAt.desc())
			.select("id")
			.first()
		if (!latest || latest.id !== submission.id)
			throw new HttpError("CONFLICT", "The maker has resubmitted since, so there is nothing to return")

		await reopenInTransaction(tx, themeProjectId, phase, reason, { grantExtension: true })

		const closed = await tx.orm.public.ReviewDispute.where({ id: disputeId })
			.where(d => d.resolvedAt.isNull())
			.updateAndCount({
				outcome: ReviewDisputeOutcome.returned,
				resolvedAt: formatDbTimestamp(new Date()),
				resolvedById: reviewerId,
			})
		if (closed === 0) throw new HttpError("CONFLICT", "That dispute is already resolved")
	})

	await logAudit({
		action: AuditAction.ADMIN_RESOLVE_DISPUTE,
		actorEmail: reviewerEmail,
		actorId: reviewerId,
		metadata: { outcome: ReviewDisputeOutcome.returned, phase, reason },
		targetId: disputeId,
		targetType: "ReviewDispute",
	})

	// The row follows the phase to returned-for-changes with the reason as its note, as the override reopen mirrors it, and the maker is told as a returned maker is told. Both mirrors and the notice are best-effort past here and never throw.
	await mirrorReviewDecision(
		themeProjectId,
		phase,
		reviewStatusFor(PhaseStatus.update_requested),
		reason,
		null,
		null,
		null,
	)
	await mirrorDisputeToYsws(themeProjectId, phase)
	await notifyReviewOutcome({ note: reason, phase, result: ReviewResult.RETURNED, themeProjectId })
}
