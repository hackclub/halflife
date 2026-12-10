"use client"

import { type ReactNode, useState } from "react"
import { DisputeGapDivider, gapDays } from "@/components/disputes/DisputeGapDivider"
import { DisputePersonLabel } from "@/components/disputes/DisputePersonLabel"
import { textWithImages } from "@/components/platform/Markdown"
import { DisputePaperActions } from "@/components/review/DisputePaperActions"
import { DisputePaperComments } from "@/components/review/DisputePaperComments"
import { formatDateTime } from "@/components/review/format"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper, StatusTag } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { TimelineCommentTargetKind } from "@/lib/enums"
import type { ReviewDetail, ReviewStatus, ReviewTimelineComment } from "@/lib/review-platform/types"

/** One entry of the paper's timeline before sorting: when it happened and its rendered node. */
interface PaperEntry {
	at: number | null
	id: string
	node: ReactNode
}

const DECISION_STATUS_TEXT: { [_ in ReviewStatus]: string } = {
	approved: "approved",
	pending: "pending",
	rejected: "rejected",
	returned: "returned for changes",
}

export function DisputePaper({
	canSendBack,
	detail,
	isAdmin = false,
	onError,
	viewerId,
}: {
	canSendBack: boolean
	detail: ReviewDetail
	/** Admins get a tiny admin-panel link beside each reviewer name, next to the public profile link. */
	isAdmin?: boolean
	onError(errors: string[]): void
	/** The viewer's own id, so their internal comments can offer removal. */
	viewerId?: string
}) {
	const runtime = useReviewRuntime()
	const { dispute } = detail
	const [reply, setReply] = useState("")
	// Expanded comment sections: every entry that already has comments starts open, and posting keeps its section open (only the form closes).
	const [commentOpen, setCommentOpen] = useState<ReadonlySet<string>>(
		() => new Set((detail.timelineComments ?? []).map(comment => `${comment.targetKind}:${comment.targetId}`)),
	)
	const [commentFormOpen, setCommentFormOpen] = useState<string | null>(null)
	const [commentDraft, setCommentDraft] = useState("")
	// Opening a section collapses any other open section that has no comments yet, so empty comment threads don't pile up open forms.
	const toggleComment = (key: string): void =>
		setCommentOpen(prev => {
			const next = new Set(prev)
			if (next.has(key)) next.delete(key)
			else {
				for (const openKey of next) {
					const [kind, ...rest] = openKey.split(":")
					const targetId = rest.join(":")
					const count = (detail.timelineComments ?? []).filter(
						comment => comment.targetKind === kind && comment.targetId === targetId,
					).length
					if (count === 0) next.delete(openKey)
				}
				next.add(key)
			}
			return next
		})
	const [busy, setBusy] = useState(false)
	const { confirm, dialog } = useReviewConfirm()
	if (!dispute) return null
	const open = dispute.resolvedAt === null
	// The phase can outlive the disputed decision (resubmitted and in review again, or approved on a later hand-in): then neither standing nor sending back applies, and the only ending is closing as superseded.
	const movedOn = detail.project.phaseStatus !== "update_requested" && detail.project.phaseStatus !== "rejected"
	const disputeId = dispute.id

	/** Asks first, then runs the task: the dispute's decisive buttons go through here, and a return-for-changes asks for its reason in the same dialog and hands it to the task. */
	async function confirmThen(
		question: string,
		task: (reason: string) => Promise<unknown>,
		reasonPrompt?: { label: string; placeholder: string },
	): Promise<void> {
		const reason = await confirm({
			message: "This is recorded in the audit log.",
			title: question,
			tone: "danger",
			...(reasonPrompt ? { confirmLabel: "Return for changes", input: reasonPrompt } : {}),
		})
		if (reason === null) return
		if (!(await flushReply())) return
		void run(() => task(reason))
	}

	// Post whatever is drafted, if anything, and say whether it landed. The ending buttons flush through here first, so a reply typed beside them is posted rather than silently discarded with the closing form; a refused post keeps the draft and stops the ending.
	async function flushReply(): Promise<boolean> {
		const trimmed = reply.trim()
		if (!trimmed) return true
		let posted = false
		await run(
			() => runtime.replyToDispute(disputeId, trimmed),
			() => {
				posted = true
				setReply("")
			},
		)
		return posted
	}

	async function run(task: () => Promise<unknown>, done?: () => void): Promise<void> {
		onError([])
		setBusy(true)
		try {
			await task()
			done?.()
			runtime.refresh()
		} catch (err) {
			onError([err instanceof Error ? err.message : "Couldn't update the dispute"])
		} finally {
			setBusy(false)
		}
	}

	const { decision } = detail.ship
	const submittedAtMs = Number.isNaN(Date.parse(detail.ship.submittedAt)) ? null : Date.parse(detail.ship.submittedAt)
	const shipSubmittedAtMs = detail.ship.submittedAtMs ?? submittedAtMs
	const decisionAtMs = decision
		? (decision.reviewedAtMs
			?? (Number.isNaN(Date.parse(decision.reviewedAt)) ? null : Date.parse(decision.reviewedAt)))
		: null
	const noteAtMs = Date.parse(dispute.createdAt)
	// A person's picture, linked name, and (for admins) tiny admin link, in that order. The admin link's inline sizing keeps it tiny here.
	const personLabel = (id: string | null | undefined, name: string, image?: string | null): ReactNode => (
		<DisputePersonLabel
			adminLinkClassName="hl-quiet-link"
			adminLinkStyle={{ fontSize: "0.72rem", marginInlineStart: "0.35rem" }}
			avatarClassName="mr-1.5 h-5 w-5 align-middle text-[0.65rem]"
			id={id}
			image={image}
			isAdmin={isAdmin}
			name={name}
		/>
	)

	// Staff-only comments grouped by the entry they pin to. Absent on packs saved before they existed, in which case no comment UI renders at all.
	const commentsByKey = new Map<string, ReviewTimelineComment[]>()
	for (const comment of detail.timelineComments ?? []) {
		const key = `${comment.targetKind}:${comment.targetId}`
		const list = commentsByKey.get(key) ?? []
		list.push(comment)
		commentsByKey.set(key, list)
	}

	// One entry's staff-only comments, with this paper's shared state and posting machinery behind it.
	const paperComments = (kind: TimelineCommentTargetKind, targetId: string): ReactNode => {
		const key = `${kind}:${targetId}`
		return (
			<DisputePaperComments
				busy={busy}
				comments={commentsByKey.get(key) ?? []}
				draft={commentDraft}
				enabled={detail.timelineComments !== undefined}
				expanded={commentOpen.has(key)}
				formOpen={commentFormOpen === key}
				isAdmin={isAdmin}
				onCancel={() => setCommentFormOpen(null)}
				onDraftChange={setCommentDraft}
				onOpenForm={() => setCommentFormOpen(key)}
				onPost={() =>
					void run(
						() => runtime.addTimelineComment(kind, targetId, commentDraft.trim()),
						() => {
							setCommentDraft("")
							setCommentFormOpen(null)
						},
					)
				}
				onRemove={commentId => void run(() => runtime.removeTimelineComment(commentId))}
				onToggle={() => toggleComment(key)}
				personLabel={personLabel}
				viewerId={viewerId}
			/>
		)
	}

	// The paper's timeline in true chronological order: this hand-in, the project's other same-phase hand-ins, decision, opening note, replies — a decision made after the dispute closed (a fresh review) sorts after the messages it followed, not before the note. The other hand-ins come from the history the detail already loads, so a resubmission still awaiting its first review shows here instead of only in the earlier-ships list below.
	const timelineEntries: PaperEntry[] = [
		{
			at: shipSubmittedAtMs,
			id: "handin",
			node: (
				<li key="handin">
					<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
						<span>
							{personLabel(detail.maker.id, detail.maker.name, detail.maker.image)} ·{" "}
							{detail.ship.resubmission ? "resubmitted" : "handed in"}
						</span>
						<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{detail.ship.submittedAt}</span>
					</p>
					{paperComments("RESUBMISSION", detail.ship.id)}
				</li>
			),
		},
		...detail.history
			.filter(item => item.kind === detail.ship.kind)
			.map(item => {
				const at =
					item.submittedAtMs ?? (Number.isNaN(Date.parse(item.submittedAt)) ? null : Date.parse(item.submittedAt))
				return {
					at,
					id: `handin-${item.id}`,
					node: (
						<li key={`handin-${item.id}`}>
							<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
								<span>
									{personLabel(detail.maker.id, detail.maker.name, detail.maker.image)} ·{" "}
									{shipSubmittedAtMs !== null && at !== null && at > shipSubmittedAtMs ? "resubmitted" : "handed in"}
								</span>
								<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{item.submittedAt}</span>
							</p>
							{paperComments("RESUBMISSION", item.id)}
						</li>
					),
				}
			}),
		...(decision
			? [
					{
						at: decisionAtMs,
						id: "decision",
						node: (
							<li
								key="decision"
								style={{
									borderRadius: 8,
									outline: "2px solid var(--color-violet-deep)",
									outlineOffset: 2,
									padding: "0.5rem 0.625rem",
								}}
							>
								<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
									<span>
										Staff ·{personLabel(decision.reviewerId, decision.reviewerName, decision.reviewerImage)}{" "}
										<StatusTag label={DECISION_STATUS_TEXT[detail.ship.status]} status={detail.ship.status} />
									</span>
									<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
										{decision.reviewedAtMs
											? formatDateTime(new Date(decision.reviewedAtMs).toISOString())
											: decision.reviewedAt}
									</span>
								</p>
								{decision.feedback.trim() ? (
									<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
										{textWithImages(decision.feedback, "decision")}
									</p>
								) : (
									<p className="entry__date">No written feedback was recorded for this review.</p>
								)}
								{decision.reviewId ? paperComments("DECISION", decision.reviewId) : null}
							</li>
						),
					},
				]
			: []),
		{
			at: noteAtMs,
			id: "note",
			node: (
				<li key="note">
					<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
						<span>{personLabel(detail.maker.id, detail.maker.name, detail.maker.image)}</span>
						<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{formatDateTime(dispute.createdAt)}</span>
					</p>
					<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
						{dispute.note}
					</p>
					{paperComments("DISPUTE_NOTE", dispute.id)}
				</li>
			),
		},
		...dispute.messages.map(message => ({
			at: Date.parse(message.at),
			id: message.id,
			node: (
				<li key={message.id}>
					<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
						<span>
							{message.fromReviewer ? "Staff · " : ""}
							{personLabel(message.authorId, message.author, message.authorImage)}
						</span>
						<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{formatDateTime(message.at)}</span>
					</p>
					<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
						{message.body}
					</p>
					{paperComments("DISPUTE_MESSAGE", message.id)}
				</li>
			),
		})),
	].toSorted((a, b) => (a.at ?? Number.NEGATIVE_INFINITY) - (b.at ?? Number.NEGATIVE_INFINITY))

	return (
		<Paper
			meta={
				open ? (
					"Open – the maker is asking for a second look"
				) : (
					<>
						{`Closed${dispute.outcome ? ` · ${dispute.outcome}` : ""}`}
						{dispute.resolvedByName ? (
							<>
								{" · by "}
								{personLabel(dispute.resolvedById, dispute.resolvedByName, dispute.resolvedByImage)}
							</>
						) : null}
					</>
				)
			}
			title="Dispute"
			variant={open ? "flag" : undefined}
		>
			{/* One timeline in one style: the decision being disputed, the maker's opening note, then every reply, each stamped with its date and time. */}
			<ul className="paper-stack" style={{ gap: "0.5rem", marginTop: "var(--space-1)" }}>
				{timelineEntries.flatMap((entry, index) => {
					const prev = timelineEntries[index - 1]
					const days = gapDays(prev?.at ?? null, entry.at)
					return days === null
						? [entry.node]
						: [<DisputeGapDivider days={days} key={`gap-${entry.id}`} labelClassName="entry__date" />, entry.node]
				})}
			</ul>
			<DisputePaperActions
				busy={busy}
				canSendBack={canSendBack}
				movedOn={movedOn}
				onCloseStands={() =>
					void confirmThen("Close this dispute and let the decision stand?", () => runtime.closeDispute(dispute.id))
				}
				onCloseSuperseded={() =>
					void confirmThen(
						detail.project.phaseStatus === "approved"
							? "Close this dispute as superseded? The phase has since been approved."
							: "Close this dispute as superseded? The phase has moved on since the disputed decision.",
						() => runtime.closeDispute(dispute.id, "superseded"),
					)
				}
				onReply={() => void flushReply()}
				onReplyChange={setReply}
				onReturnForChanges={() =>
					void confirmThen(
						"Return this phase for changes? The rejection is replaced by a return, and the maker gets a week to fix it.",
						reason => runtime.returnDisputeForChanges(dispute.id, reason),
						{ label: "What should the maker change?", placeholder: "Say what to fix, in a sentence or two" },
					)
				}
				onSendBack={() =>
					void confirmThen("Uphold the dispute and send this phase back to the queue?", () =>
						runtime.sendDisputeBack(dispute.id),
					)
				}
				open={open}
				phaseStatus={detail.project.phaseStatus}
				reply={reply}
			/>
			{dialog}
		</Paper>
	)
}
