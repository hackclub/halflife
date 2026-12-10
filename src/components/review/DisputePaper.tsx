"use client"

import Link from "next/link"
import { type ReactNode, useRef, useState } from "react"
import { textWithImages } from "@/components/platform/Markdown"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper, StatusTag } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { ReviewDetail, ReviewStatus } from "@/lib/review-platform/types"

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
}: {
	canSendBack: boolean
	detail: ReviewDetail
	/** Admins get a tiny admin-panel link beside each reviewer name, next to the public profile link. */
	isAdmin?: boolean
	onError(errors: string[]): void
}) {
	const runtime = useReviewRuntime()
	const { dispute } = detail
	const [reply, setReply] = useState("")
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
								{dispute.resolvedById ? (
									<Link href={`/u/${dispute.resolvedById}`}>{dispute.resolvedByName}</Link>
								) : (
									dispute.resolvedByName
								)}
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
				<li>
					<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
						<span>
							Maker · {detail.maker.name} · {detail.ship.resubmission ? "resubmitted" : "handed in"}
						</span>
						<span>{detail.ship.submittedAt}</span>
					</p>
				</li>
				{gapDivider(submittedAtMs, decisionAtMs, "gap-decision")}
				{decision ? (
					<li
						style={{
							borderRadius: 8,
							outline: "2px solid var(--color-violet-deep)",
							outlineOffset: 2,
							padding: "0.5rem 0.625rem",
						}}
					>
						<p className="entry__date" style={{ display: "flex", gap: "1rem", justifyContent: "space-between" }}>
							<span>
								Staff ·{" "}
								{decision.reviewerId ? (
									<>
										<Link href={`/u/${decision.reviewerId}`}>{decision.reviewerName}</Link>
										{adminLink(decision.reviewerId)}
									</>
								) : (
									decision.reviewerName
								)}{" "}
								<StatusTag label={DECISION_STATUS_TEXT[detail.ship.status]} status={detail.ship.status} />
							</span>
							<span>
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
					</li>
				) : null}
				{gapDivider(decisionAtMs, noteAtMs, "gap-note")}
				<li>
					<p className="entry__date">
						Maker · {detail.maker.name} · {when(dispute.createdAt)}
					</p>
					<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
						{dispute.note}
					</p>
				</li>
				{dispute.messages.flatMap((message, index) => {
					const prevMessage = dispute.messages[index - 1]
					const prevAt = prevMessage ? Date.parse(prevMessage.at) : noteAtMs
					return [
						gapDivider(prevAt, Date.parse(message.at), `gap-${message.id}`),
						<li key={message.id}>
							<p className="entry__date">
								{message.fromReviewer ? "Staff" : "Maker"} ·{" "}
								{message.fromReviewer && message.authorId ? (
									<>
										<Link href={`/u/${message.authorId}`}>{message.author}</Link>
										{adminLink(message.authorId)}
									</>
								) : (
									message.author
								)}{" "}
								· {when(message.at)}
							</p>
							<p className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
								{message.body}
							</p>
						</li>,
					]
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
