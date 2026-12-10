import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge, type BadgeTone, PageHeader, Panel, Table } from "@/app/components/ui"
import { DisputeThread } from "@/components/disputes/DisputeThread"
import { textWithImages } from "@/components/platform/Markdown"
import { HardLink } from "@/components/site/HardLink"
import { formatUtcDateTime } from "@/lib/deadline"
import { displayName } from "@/lib/display-name"
import type { Phase, ReviewResult } from "@/lib/enums"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasPermission, Permission, Role } from "@/lib/permissions"
import { listDisputes } from "@/lib/queries/admin-disputes"
import { getSubmissionDetail } from "@/lib/queries/review"
import { DISPUTE_PHASE_STATUS_TEXT, DISPUTE_PHASE_STATUS_TONE } from "@/lib/review-state"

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

const REVIEW_RESULT_TEXT: { [_ in ReviewResult]: string } = {
	APPROVED: "approved",
	REJECTED: "rejected",
	RETURNED: "returned for changes",
}

const REVIEW_RESULT_TONE: { [_ in ReviewResult]: BadgeTone } = {
	APPROVED: "success",
	REJECTED: "danger",
	RETURNED: "warning",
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

	return (
		<div className="hl-stack">
			<PageHeader
				actions={
					<div className="hl-row">
						{isAdmin ? (
							<>
								<Link className="hl-btn" href={`/admin/projects?q=${encodeURIComponent(project.id)}`}>
									Open project in admin panel
								</Link>
								<Link className="hl-btn" href={`/admin/users/${project.userId}`}>
									Open user in admin panel
								</Link>
							</>
						) : null}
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
							<Link href={`/projects/${project.id}`}>{project.title || detail.themeLabel}</Link>
						</td>
					</tr>
					<tr>
						<td>Participant</td>
						<td>
							<Link href={`/u/${project.userId}`}>{participant}</Link>
						</td>
					</tr>
					<tr>
						<td>Phase</td>
						<td>{PHASE_LABEL[submission.phase]}</td>
					</tr>
					<tr>
						<td>Phase status</td>
						<td>
							<Badge tone={DISPUTE_PHASE_STATUS_TONE[phaseStatus]}>{DISPUTE_PHASE_STATUS_TEXT[phaseStatus]}</Badge>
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
							<HardLink href={`/reviews/${id}`}>Open the ship on the review platform</HardLink>
						</td>
					</tr>
				</Table>
				{!resolved && !canStillBeSentBack ? (
					<p className="hl-hint">
						The phase has moved on since the decision this dispute questions, so it can no longer be sent back or left
						standing. Close it as superseded instead; the phase&apos;s current state is unaffected.
					</p>
				) : null}
				<p className="hl-label-text">Review feedback</p>
				{/* A reviewer's note is plain text, its line breaks worth keeping, but a screenshot pasted into it is a Markdown image and has to draw: these are the notes a dispute is argued against, and reading `![shot](https://…)` instead of the shot is no use to the reviewer deciding it. */}
				{reviewList.length > 0 ? (
					<ol className="hl-dispute-list">
						{reviewList.map(review => {
							const text = review.feedback.trim()
							return (
								<li className="hl-dispute-item" key={review.id}>
									<span className="hl-hint">
										<Badge tone={REVIEW_RESULT_TONE[review.result]}>{REVIEW_RESULT_TEXT[review.result]}</Badge>{" "}
										{displayName(review.reviewer, review.reviewerName ?? "A reviewer")} ·{" "}
										{formatUtcDateTime(review.createdAt)}
										{review.disputed ? " · the disputed review" : null}
										{review.invalidated ? " · invalidated" : null}
									</span>
									{text ? (
										<p className="whitespace-pre-wrap" data-dispute-message="decision">
											{textWithImages(text, review.id)}
										</p>
									) : (
										<p className="hl-hint">No written feedback was recorded for this review.</p>
									)}
								</li>
							)
						})}
					</ol>
				) : (
					<p className="hl-hint">No reviews were recorded for this phase.</p>
				)}
			</Panel>

			<DisputeThread
				canSendBack={hasPermission(roles, Permission.OVERRIDE_DECISIONS)}
				dispute={{
					at: dispute.createdAt.getTime(),
					id: dispute.id,
					messages: dispute.messages.map(m => ({
						at: m.createdAt.getTime(),
						body: m.body,
						fromReviewer: m.fromReviewer,
						id: m.id,
						reviewerName: m.author ? displayName(m.author) : null,
					})),
					note: dispute.note,
					outcome: dispute.outcome,
					resolvedAt: dispute.resolvedAt?.getTime() ?? null,
				}}
				phaseStatus={phaseStatus}
				reviewerActions
				surface="console"
				viewer="reviewer"
			/>
		</div>
	)
}
