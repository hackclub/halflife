import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge, PageHeader, Panel, Table } from "@/app/components/ui"
import { type DisputeInternalComment, DisputeThread } from "@/components/disputes/DisputeThread"
import { HardLink } from "@/components/site/HardLink"
import { avatarUrl } from "@/lib/avatar"
import { formatUtcDateTime } from "@/lib/deadline"
import { displayName } from "@/lib/display-name"
import type { Phase } from "@/lib/enums"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasPermission, Permission, Role } from "@/lib/permissions"
import { listDisputes } from "@/lib/queries/admin-disputes"
import { getSubmissionDetail } from "@/lib/queries/review"
import {
	approvalStage,
	disputePhaseStatusBadgeTone,
	disputePhaseStatusText,
	disputeResubmissions,
	isProvisionalApproval,
	latestFinalResult,
} from "@/lib/review-state"

export const metadata: Metadata = {
	title: "Dispute",
}

export const dynamic = "force-dynamic"

interface Props {
	params: Promise<{ id: string }>
}

const PHASE_LABEL: { [_ in Phase]: string } = {
	BUILD: "Build",
	DESIGN: "Design",
}

/**
 * One dispute, answered from the disputes queue. The id is the submission's, as the review links carry it, so a link from a project, a notification or the program page lands here.
 *
 * Beside the thread it names what is being disputed and where to go next: the project, the participant, the ship on the review platform, and the next open dispute in the queue, so a run through the queue does not need a trip back to the list.
 */
export default async function AdminDisputePage({ params }: Props) {
	const { user, roles } = await requirePermissionPage(Permission.REVIEW_SUBMISSIONS)
	const isAdmin = roles.includes(Role.ADMIN)
	const { id } = await params

	const detail = await getSubmissionDetail(id, user.id)
	const dispute = detail?.submission.dispute
	if (!detail || !dispute) notFound()

	const { submission } = detail
	const project = submission.themeProject
	const queue = (await listDisputes({ state: "open" })).rows
	const position = queue.findIndex(row => row.submissionId === id)
	const earlier = position > 0 ? queue[position - 1] : undefined
	const later = position === -1 ? undefined : queue[position + 1]
	const resolved = dispute.resolvedAt !== null
	const participant = displayName(project.user) ?? "-"
	const phaseStatus = submission.phase === "DESIGN" ? project.designStatus : project.buildStatus
	// Upholding a dispute sends the hand-in back to review, which only means anything while the phase still carries the decision being disputed – the same two statuses `sendDisputedPhaseBack` accepts.
	const canStillBeSentBack = phaseStatus === "update_requested" || phaseStatus === "rejected"
	// A send-back can invalidate the decision, but it is still the review the maker disputed.
	const disputedReview = submission.reviews.find(
		review =>
			review.pass === "FINAL"
			&& review.result !== "APPROVED"
			&& review.createdAt.getTime() <= dispute.createdAt.getTime(),
	)
	// Every review of this phase in one chronological list: this hand-in's own reviews, plus later hand-ins' (from the project's prior reviews) that are not already among them, so settling the dispute reads against what reviewers have said since, not only the note being disputed.
	const ownReviewIds = new Set(submission.reviews.map(review => review.id))
	const reviewList = [
		...submission.reviews.map(review => ({ ...review, disputed: review.id === disputedReview?.id })),
		...detail.priorReviews
			.filter(prior => prior.submission.phase === submission.phase && !ownReviewIds.has(prior.id))
			.map(prior => ({ ...prior, disputed: false })),
	].toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
	// A T1 approval held for T2 leaves the phase `in_review`, so naming it keeps the status below from reading as a hand-in still awaiting its first review.
	const provisionalApproval = isProvisionalApproval(phaseStatus, reviewList)
	const latestResult = latestFinalResult(reviewList)
	// The phase's other hand-ins, marked where the maker handed each in, so a resubmission reads as the event it was between the reviews around it. From the submissions list, not the prior reviews: a resubmission still awaiting its first review has no review to derive it from, and hiding it made the disputed return look like the latest word while the phase sat in review on the new hand-in.
	const resubmissions = disputeResubmissions(detail.submissions, submission.phase, submission)

	// Staff-only comments grouped by the entry they pin to, for the thread to render under each one.
	const internalComments: { [_: string]: DisputeInternalComment[] } = {}
	for (const comment of detail.timelineComments) {
		const key = `${comment.targetKind}:${comment.targetId}`
		const list = internalComments[key] ?? []
		list.push({
			authorId: comment.authorId,
			authorImage: comment.authorImage,
			authorName: comment.authorName,
			body: comment.body,
			createdAt: comment.createdAt.getTime(),
			id: comment.id,
		})
		internalComments[key] = list
	}

	return (
		<div className="hl-stack">
			<PageHeader
				actions={
					<div className="hl-row">
						{earlier ? (
							<Link className="hl-btn" href={`/admin/disputes/${earlier.submissionId}`}>
								← Earlier in queue
							</Link>
						) : null}
						{later ? (
							<Link className="hl-btn" href={`/admin/disputes/${later.submissionId}`}>
								Next in queue →
							</Link>
						) : null}
						<Badge tone={resolved ? "muted" : "warning"}>{resolved ? "closed" : "open"}</Badge>
					</div>
				}
				compact
				subtitle={
					<>
						<Link href={`/u/${project.userId}`}>{participant}</Link> · {PHASE_LABEL[submission.phase]}
					</>
				}
				title={`${detail.themeLabel} · dispute`}
			/>

			<p>
				<Link href="/admin/disputes">← All disputes</Link>
			</p>

			<Panel title="Context">
				<Table head={["Detail", "Value"]}>
					<tr>
						<td>Project</td>
						<td>
							<Link className="hl-entity-name hl-quiet-link" href={`/projects/${project.id}`}>
								{project.title || detail.themeLabel}
							</Link>
							{isAdmin ? (
								<div className="hl-entity-links">
									<Link className="hl-quiet-link" href={`/admin/projects?q=${encodeURIComponent(project.id)}`}>
										Admin panel
									</Link>
								</div>
							) : null}
						</td>
					</tr>
					<tr>
						<td>Participant</td>
						<td>
							<Link className="hl-entity-name hl-quiet-link" href={`/u/${project.userId}`}>
								{participant}
							</Link>
							{isAdmin ? (
								<div className="hl-entity-links">
									<Link className="hl-quiet-link" href={`/admin/users/${project.userId}`}>
										Admin panel
									</Link>
								</div>
							) : null}
						</td>
					</tr>
					<tr>
						<td>Phase</td>
						<td>{PHASE_LABEL[submission.phase]}</td>
					</tr>
					<tr>
						<td>Phase status</td>
						<td>
							<Badge tone={disputePhaseStatusBadgeTone(phaseStatus, provisionalApproval, latestResult)}>
								{disputePhaseStatusText(phaseStatus, provisionalApproval, latestResult)}
							</Badge>
						</td>
					</tr>
					<tr>
						<td>Opened</td>
						<td className="hl-mono">{formatUtcDateTime(dispute.createdAt)}</td>
					</tr>
					<tr>
						<td>Dispute</td>
						<td>{resolved ? `Closed${dispute.outcome ? ` · ${dispute.outcome.toLowerCase()}` : ""}` : "Open"}</td>
					</tr>
					<tr>
						<td>Ship</td>
						<td>
							<HardLink className="hl-quiet-link" href={`/reviews/${id}`}>
								Open the ship on the review platform
							</HardLink>
						</td>
					</tr>
				</Table>
				{!resolved && !canStillBeSentBack ? (
					<p className="hl-hint">
						{provisionalApproval
							? "The phase has a T1 approval waiting on T2, so it can no longer be sent back or left standing. Close it as superseded instead; the phase's current state is unaffected."
							: "The phase has moved on since the decision this dispute questions, so it can no longer be sent back or left standing. Close it as superseded instead; the phase's current state is unaffected."}
					</p>
				) : null}
			</Panel>

			<DisputeThread
				canSendBack={hasPermission(roles, Permission.OVERRIDE_DECISIONS)}
				dispute={{
					at: dispute.createdAt.getTime(),
					id: dispute.id,
					makerId: project.userId,
					makerImage: avatarUrl(project.user),
					makerName: participant === "-" ? null : participant,
					messages: dispute.messages.map(m => ({
						at: m.createdAt.getTime(),
						body: m.body,
						fromReviewer: m.fromReviewer,
						id: m.id,
						reviewerId: m.fromReviewer ? (m.author?.id ?? null) : null,
						reviewerImage: m.fromReviewer ? avatarUrl(m.author) : null,
						reviewerName: m.author ? displayName(m.author) : null,
					})),
					note: dispute.note,
					outcome: dispute.outcome,
					resolvedAt: dispute.resolvedAt?.getTime() ?? null,
					resolvedById: dispute.resolvedById,
					resolvedByImage: dispute.resolvedByImage,
					resolvedByName: dispute.resolvedByName,
				}}
				internalComments={internalComments}
				isAdmin={isAdmin}
				phaseStatus={phaseStatus}
				provisionalApproval={provisionalApproval}
				resubmissions={resubmissions}
				reviewerActions
				reviews={reviewList.map(review => ({
					approvalStage: approvalStage(review),
					at: review.createdAt.getTime(),
					body: review.feedback,
					disputed: review.disputed,
					id: review.id,
					invalidated: review.invalidated,
					result: review.result,
					reviewerId: review.reviewerId ?? null,
					reviewerImage: avatarUrl(review.reviewer),
					reviewerName: displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
				}))}
				surface="console"
				viewer="reviewer"
				viewerId={user.id}
			/>
		</div>
	)
}
