"use client"

import Link from "next/link"
import { type ReactNode, useRef, useState } from "react"
import { Avatar } from "@/components/platform/Avatar"
import { textWithImages } from "@/components/platform/Markdown"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper, StatusTag } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { ReviewDetail, ReviewStatus, ReviewTimelineComment } from "@/lib/review-platform/types"

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

// A silence of over a week gets a rule through the list saying how long it was, so the next entry reads as after a gap, not as the next breath.
function gapDivider(from: number | null, to: number | null, key: string): ReactNode {
	if (from === null || to === null || to - from < WEEK_MS) return null
	const days = Math.floor((to - from) / DAY_MS)
	return (
		<li aria-hidden="true" className="flex items-center gap-3" key={key}>
			<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
			<span className="entry__date">{days} days later</span>
			<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
		</li>
	)
}

const DECISION_STATUS_TEXT: { [_ in ReviewStatus]: string } = {
	approved: "approved",
	pending: "pending",
	rejected: "rejected",
	returned: "returned for changes",
}

const when = (iso: string): string => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })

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
	const replyField = useRef<HTMLTextAreaElement>(null)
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
	const decisionAtMs = decision
		? (decision.reviewedAtMs
			?? (Number.isNaN(Date.parse(decision.reviewedAt)) ? null : Date.parse(decision.reviewedAt)))
		: null
	const noteAtMs = Date.parse(dispute.createdAt)
	// The tiny beside-the-name jump to the same person's admin page, for admins only. The quiet-link class is the console's; the inline sizing keeps it tiny here too.
	const adminLink = (id: string | null | undefined): ReactNode =>
		isAdmin && id ? (
			<Link
				className="hl-quiet-link"
				href={`/admin/users/${id}`}
				style={{ fontSize: "0.72rem", marginInlineStart: "0.35rem" }}
			>
				admin
			</Link>
		) : null

	// A person's picture, linked name, and (for admins) tiny admin link, in that order.
	const personLabel = (id: string | null | undefined, name: string, image?: string | null): ReactNode => (
		<>
			{id ? (
				<Avatar
					className="mr-1.5 h-5 w-5 align-middle text-[0.65rem]"
					image={image ?? null}
					name={name}
					shape="square"
				/>
			) : null}
			{id ? <Link href={`/u/${id}`}>{name}</Link> : name}
			{adminLink(id)}
		</>
	)

	// Staff-only comments grouped by the entry they pin to. Absent on packs saved before they existed, in which case no comment UI renders at all.
	const commentsByKey = new Map<string, ReviewTimelineComment[]>()
	for (const comment of detail.timelineComments ?? []) {
		const key = `${comment.targetKind}:${comment.targetId}`
		const list = commentsByKey.get(key) ?? []
		list.push(comment)
		commentsByKey.set(key, list)
	}

	// The bubble at the left of an entry's meta row: a speech bubble with the comment count, expanding the comments below when clicked.
	function commentButton(
		kind: "DECISION" | "RESUBMISSION" | "DISPUTE_MESSAGE" | "DISPUTE_NOTE" | "DISPUTE_OUTCOME",
		targetId: string,
	): ReactNode {
		if (!detail.timelineComments) return null
		const key = `${kind}:${targetId}`
		const expanded = commentOpen.has(key)
		const count = commentsByKey.get(key)?.length ?? 0
		return (
			<button
				aria-expanded={expanded}
				aria-label={`Internal comments (${count})`}
				onClick={() => {
					toggleComment(key)
					// Opening a section with no comments yet goes straight to the form; with comments, the form waits behind its Add link below them.
					if (!expanded && count === 0) setCommentFormOpen(key)
				}}
				style={{
					alignItems: "center",
					background: "transparent",
					border: "1.5px solid currentColor",
					borderRadius: 999,
					color: "var(--color-ink-muted)",
					cursor: "pointer",
					display: "inline-flex",
					fontSize: "0.72rem",
					fontWeight: 700,
					gap: "0.3rem",
					lineHeight: 1.4,
					marginInlineEnd: "0.5rem",
					padding: "0.05rem 0.5rem",
				}}
				title="Internal comments"
				type="button"
			>
				<svg
					aria-hidden="true"
					fill="none"
					height="12"
					stroke="currentColor"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="2"
					viewBox="0 0 24 24"
					width="12"
				>
					<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
				</svg>
				<span>{count}</span>
			</button>
		)
	}

	function renderComments(
		kind: "DECISION" | "RESUBMISSION" | "DISPUTE_MESSAGE" | "DISPUTE_NOTE" | "DISPUTE_OUTCOME",
		targetId: string,
	): ReactNode {
		if (!detail.timelineComments) return null
		const key = `${kind}:${targetId}`
		const comments = commentsByKey.get(key) ?? []
		if (!commentOpen.has(key)) return null
		return (
			<div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", marginLeft: "1.25rem" }}>
				{comments.map(comment => (
					<div key={comment.id}>
						<p
							className="entry__date"
							style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}
						>
							{personLabel(comment.authorId, comment.authorName, comment.authorImage)} · {when(comment.createdAt)}
							{comment.authorId === viewerId || isAdmin ? (
								<>
									{" · "}
									<button
										onClick={() => void run(() => runtime.removeTimelineComment(comment.id))}
										style={{
											background: "none",
											border: "none",
											color: "inherit",
											cursor: "pointer",
											font: "inherit",
											padding: 0,
											textDecoration: "underline",
										}}
										type="button"
									>
										remove
									</button>
								</>
							) : null}
						</p>
						<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
							{comment.body}
						</p>
					</div>
				))}
				{commentFormOpen === key ? (
					<div className="form mt-[var(--space-1)]" style={{ gap: "0.35rem", marginTop: "-0.4rem" }}>
						<textarea
							aria-label="Internal comment"
							className="field__textarea"
							maxLength={2000}
							onChange={e => setCommentDraft(e.target.value)}
							placeholder="Internal comment — reviewers only"
							rows={2}
							style={{ maxWidth: "28rem" }}
							value={commentDraft}
						/>
						<div className="form__actions" style={{ gap: "0.35rem" }}>
							<button
								className="btn btn--ink btn--sm"
								disabled={busy || !commentDraft.trim()}
								onClick={() =>
									void run(
										() => runtime.addTimelineComment(kind, targetId, commentDraft.trim()),
										() => {
											setCommentDraft("")
											setCommentFormOpen(null)
										},
									)
								}
								type="button"
							>
								Post comment
							</button>
							<button
								className="btn btn--ghost btn--sm"
								disabled={busy}
								onClick={() => {
									setCommentFormOpen(null)
									if (!comments.length) toggleComment(key)
								}}
								type="button"
							>
								Cancel
							</button>
						</div>
					</div>
				) : (
					<button
						className="entry__date"
						onClick={() => {
							setCommentFormOpen(key)
							setCommentDraft("")
						}}
						style={{
							alignSelf: "flex-start",
							background: "none",
							border: "none",
							cursor: "pointer",
							font: "inherit",
							padding: 0,
							textAlign: "left",
							textDecoration: "underline",
						}}
						type="button"
					>
						Add internal comment
					</button>
				)}
			</div>
		)
	}

	// The paper's timeline in true chronological order: hand-in, decision, opening note, replies — a decision made after the dispute closed (a fresh review) sorts after the messages it followed, not before the note.
	type PaperEntry = { at: number | null; id: string; node: ReactNode }
	const timelineEntries: PaperEntry[] = [
		{
			at: submittedAtMs,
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
					<div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
						{commentButton("RESUBMISSION", detail.ship.id)}
					</div>
					{renderComments("RESUBMISSION", detail.ship.id)}
				</li>
			),
		},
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
										{decision.reviewedAtMs ? when(new Date(decision.reviewedAtMs).toISOString()) : decision.reviewedAt}
									</span>
								</p>
								{decision.feedback.trim() ? (
									<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
										{textWithImages(decision.feedback, "decision")}
									</p>
								) : (
									<p className="entry__date">No written feedback was recorded for this review.</p>
								)}
								{decision.reviewId ? (
									<>
										<div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
											{commentButton("DECISION", decision.reviewId)}
										</div>
										{renderComments("DECISION", decision.reviewId)}
									</>
								) : null}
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
						<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{when(dispute.createdAt)}</span>
					</p>
					<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
						{dispute.note}
					</p>
					<div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
						{commentButton("DISPUTE_NOTE", dispute.id)}
					</div>
					{renderComments("DISPUTE_NOTE", dispute.id)}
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
						<span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{when(message.at)}</span>
					</p>
					<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
						{message.body}
					</p>
					<div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
						{commentButton("DISPUTE_MESSAGE", message.id)}
					</div>
					{renderComments("DISPUTE_MESSAGE", message.id)}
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
					const divider = gapDivider(prev?.at ?? null, entry.at, `gap-${entry.id}`)
					return divider ? [divider, entry.node] : [entry.node]
				})}
			</ul>
			<div className="form mt-[var(--space-1)]">
				<textarea
					aria-label="Reply to the maker"
					className="field__textarea"
					onChange={e => setReply(e.target.value)}
					placeholder="Reply to the maker"
					ref={replyField}
					style={{ minHeight: "4rem" }}
					value={reply}
				/>
				<div className="form__actions">
					<button
						className="btn btn--ink btn--sm"
						disabled={busy || !reply.trim()}
						onClick={() => void flushReply()}
						type="button"
					>
						Reply
					</button>
					{open && movedOn ? (
						<button
							className="btn btn--ghost btn--sm"
							disabled={busy}
							onClick={() =>
								void confirmThen(
									detail.project.phaseStatus === "approved"
										? "Close this dispute as superseded? The phase has since been approved."
										: "Close this dispute as superseded? The phase has moved on since the disputed decision.",
									() => runtime.closeDispute(dispute.id, "superseded"),
								)
							}
							type="button"
						>
							Close as superseded
						</button>
					) : open ? (
						<button
							className="btn btn--ghost btn--sm"
							disabled={busy}
							onClick={() =>
								void confirmThen("Close this dispute and let the decision stand?", () =>
									runtime.closeDispute(dispute.id),
								)
							}
							type="button"
						>
							Close, decision stands
						</button>
					) : null}
					{open && canSendBack && detail.project.phaseStatus === "rejected" ? (
						<button
							className="btn btn--ghost btn--sm"
							disabled={busy}
							onClick={() =>
								void confirmThen(
									"Return this phase for changes? The rejection is replaced by a return, and the maker gets a week to fix it.",
									reason => runtime.returnDisputeForChanges(dispute.id, reason),
									{ label: "What should the maker change?", placeholder: "Say what to fix, in a sentence or two" },
								)
							}
							type="button"
						>
							Return for changes
						</button>
					) : null}
					{open && canSendBack && !movedOn ? (
						<button
							className="btn btn--ghost btn--sm"
							disabled={busy}
							onClick={() =>
								void confirmThen("Uphold the dispute and send this phase back to the queue?", () =>
									runtime.sendDisputeBack(dispute.id),
								)
							}
							type="button"
						>
							Uphold, send back
						</button>
					) : null}
				</div>
			</div>
			{dialog}
		</Paper>
	)
}
