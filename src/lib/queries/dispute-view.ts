import "server-only"
import { displayName } from "@/lib/display-name"
import { Phase, PhaseStatus, type ReviewDisputeOutcome } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import { getSubmissionDetail, type SubmissionDetailView } from "@/lib/queries/review"
import { findDisputedReview, isProvisionalApproval } from "@/lib/review-state"

/**
 * One dispute as staff tools read it over RPC and MCP: what the dispute page draws, as plain data.
 *
 * Built field by field rather than passed through, so no email, Slack ID or risk flag can ride along on a row.
 */

export type DisputeAction = "closeStands" | "closeSuperseded" | "reply" | "returnForChanges" | "sendBack"

export interface DisputeViewer {
	canOverride: boolean
	id: string
	isAdmin: boolean
}

type Review = SubmissionDetailView["priorReviews"][number] | SubmissionDetailView["submission"]["reviews"][number]

/**
 * The procedures that would accept this viewer on this dispute, mirroring the checks in `lib/disputes`, so an agent does not have to find out by being refused.
 */
function actionsFor(detail: SubmissionDetailView, viewer: DisputeViewer, phaseStatus: PhaseStatus): DisputeAction[] {
	const { submission, submissions } = detail
	const { dispute } = submission
	if (!dispute || dispute.userId === viewer.id) return []
	if (dispute.resolvedAt) return ["reply"]
	const decidedByViewer = submission.reviews.some(review => review.reviewerId === viewer.id)
	if (decidedByViewer && !viewer.isAdmin) return ["reply"]
	const carriesDecision = phaseStatus === PhaseStatus.update_requested || phaseStatus === PhaseStatus.rejected
	const actions: DisputeAction[] = ["reply", carriesDecision ? "closeStands" : "closeSuperseded"]
	const latest = submissions.filter(handIn => handIn.phase === submission.phase).at(-1)
	if (!viewer.canOverride || !carriesDecision || latest?.id !== submission.id) return actions
	actions.push("sendBack")
	if (phaseStatus === PhaseStatus.rejected) actions.push("returnForChanges")
	return actions
}

const reviewView = (review: Review) => ({
	at: review.createdAt.toISOString(),
	deflationReason: review.deflationReason,
	feedback: review.feedback,
	id: review.id,
	invalidated: review.invalidated,
	pass: review.pass,
	projectHours: review.projectHours,
	reason: review.reason,
	result: review.result,
	reviewerId: review.reviewerId,
	reviewerName: displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
})

/** Finds a dispute by its own id, or by the id of the hand-in it is on, which is what the console's dispute links carry. */
async function submissionIdFor(id: string): Promise<string> {
	const byId = await db.orm.public.ReviewDispute.whereUnique({ id }).select("submissionId").first()
	if (byId) return byId.submissionId
	const bySubmission = await db.orm.public.ReviewDispute.where({ submissionId: id }).select("submissionId").first()
	if (!bySubmission) throw new HttpError("NOT_FOUND", "Dispute not found")
	return bySubmission.submissionId
}

export async function getDisputeView(id: string, viewer: DisputeViewer) {
	const submissionId = await submissionIdFor(id)
	// Null for the viewer's own project, as on the dispute page. Voided reviews are history only admins see.
	const detail = await getSubmissionDetail(submissionId, viewer.id, { includeVoided: viewer.isAdmin })
	const dispute = detail?.submission.dispute
	if (!detail || !dispute) throw new HttpError("NOT_FOUND", "Dispute not found")

	const { submission } = detail
	const project = submission.themeProject
	const phaseStatus = submission.phase === Phase.DESIGN ? project.designStatus : project.buildStatus
	const ownIds = new Set(submission.reviews.map(review => review.id))
	const reviews: Review[] = [
		...submission.reviews,
		...detail.priorReviews.filter(prior => prior.submission.phase === submission.phase && !ownIds.has(prior.id)),
	].toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
	const disputed = findDisputedReview(submission.reviews, dispute.createdAt)

	return {
		availableActions: actionsFor(detail, viewer, phaseStatus),
		dispute: {
			id: dispute.id,
			messages: dispute.messages.map(message => ({
				at: message.createdAt.toISOString(),
				authorName: displayName(message.author, message.fromReviewer ? "A reviewer" : "The maker"),
				body: message.body,
				fromReviewer: message.fromReviewer,
				id: message.id,
			})),
			note: dispute.note,
			openedAt: dispute.createdAt.toISOString(),
			outcome: dispute.outcome as ReviewDisputeOutcome | null,
			resolvedAt: dispute.resolvedAt?.toISOString() ?? null,
			resolvedByName: dispute.resolvedByName,
		},
		disputedReview: disputed ? reviewView(disputed) : null,
		handIns: detail.submissions
			.filter(handIn => handIn.phase === submission.phase)
			.map(handIn => ({
				at: handIn.createdAt.toISOString(),
				disputed: handIn.id === submission.id,
				id: handIn.id,
			})),
		internalComments: detail.timelineComments.map(comment => ({
			at: comment.createdAt.toISOString(),
			authorName: comment.authorName,
			body: comment.body,
			id: comment.id,
			targetId: comment.targetId,
			targetKind: comment.targetKind,
		})),
		phase: submission.phase,
		phaseStatus,
		project: {
			id: project.id,
			makerId: project.userId,
			makerName: displayName(project.user),
			title: project.title || detail.themeLabel,
		},
		/** A T1 approval held for T2 leaves the phase `in_review`. */
		provisionalApproval: isProvisionalApproval(phaseStatus, reviews),
		reviews: reviews.map(reviewView),
		submissionId: submission.id,
		url: `/admin/disputes/${submission.id}`,
	}
}
