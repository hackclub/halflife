import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge, PageHeader, Panel, statusTone, Table } from "@/app/components/ui"
import { DisputeThread } from "@/components/disputes/DisputeThread"
import { textWithImages } from "@/components/platform/Markdown"
import { HardLink } from "@/components/site/HardLink"
import { formatUtcDateTime } from "@/lib/deadline"
import { displayName } from "@/lib/display-name"
import type { Phase, PhaseStatus } from "@/lib/enums"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasPermission, Permission, Role } from "@/lib/permissions"
import { listDisputes } from "@/lib/queries/admin-disputes"
import { getSubmissionDetail } from "@/lib/queries/review"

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
 * Where the disputed phase stands now, in a maker's words rather than the database's. The console's `statusLabel` would say "update requested" for the same row, which is the name of a column value, not the decision the maker was handed.
 *
 * This is not the decision the dispute is about – that review sits in the panel below and never changes. A phase moves on without it: the maker resubmits, a reviewer sends the hand-in back, an admin approves over an old rejection. The row says which, so a reviewer knows whether upholding this dispute still has anything to send back.
 */
const PHASE_STATUS_LABEL: { [_ in PhaseStatus]: string } = {
	approved: "approved",
	draft: "not submitted",
	in_review: "in review",
	rejected: "rejected",
	update_requested: "returned for changes",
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
	const feedback = disputedReview?.feedback.trim()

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
							<Badge tone={statusTone(phaseStatus)}>{PHASE_STATUS_LABEL[phaseStatus]}</Badge>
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
						The phase has moved on since the decision this dispute questions, so the decision no longer stands and
						upholding the dispute would have nothing to send back. The only ending left is for it to stand.
					</p>
				) : null}
			</Panel>

			<Panel title="Original review feedback">
				{feedback ? (
					// A reviewer's note is plain text, its line breaks worth keeping, but a screenshot pasted into it is a Markdown image and has to draw: this is the note a dispute is argued against, and reading `![shot](https://…)` instead of the shot is no use to the reviewer deciding it.
					<p className="whitespace-pre-wrap" data-dispute-message="decision">
						{textWithImages(feedback, "feedback")}
					</p>
				) : (
					<p className="hl-hint">No written feedback was recorded for this review.</p>
				)}
			</Panel>

			<DisputeThread
				closeUrl={`/api/admin/disputes/${dispute.id}/close`}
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
				replyUrl={`/api/admin/disputes/${dispute.id}/messages`}
				sendBackUrl={
					hasPermission(roles, Permission.OVERRIDE_DECISIONS)
						? `/api/admin/disputes/${dispute.id}/send-back`
						: undefined
				}
				surface="console"
				viewer="reviewer"
			/>
		</div>
	)
}
