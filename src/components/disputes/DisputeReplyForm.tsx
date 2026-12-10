import type { ReactNode } from "react"
import type { DisputeSkin } from "@/components/disputes/DisputeThread"
import type { PhaseStatus } from "@/lib/enums"

/**
 * The reply box under the thread, and – for a reviewer on an open dispute – the endings the phase still allows: closing with the decision left standing, returning a rejection for changes, sending the hand-in back for a fresh review, or closing as superseded once it has moved on past the disputed decision.
 *
 * Every ending flushes a drafted reply first and asks before it runs; that machinery (and every RPC call) stays in the thread, which hands this form zero-argument callbacks. Replies land even after the dispute is closed, but the endings only while it is open.
 */
export function DisputeReplyForm({
	body,
	busy,
	canSendBack,
	disputeId,
	error,
	movedOn,
	onBodyChange,
	onCloseStands,
	onCloseSuperseded,
	onReply,
	onReturnForChanges,
	onSendBack,
	open,
	phaseStatus,
	reviewerActions,
	skin,
	viewer,
}: {
	body: string
	/** The key of the action currently posting, or null when idle. */
	busy: string | null
	/** Reviewers holding `OVERRIDE_DECISIONS` can send the hand-in back. Only meaningful with `reviewerActions`. */
	canSendBack: boolean
	disputeId: string
	error: string | null
	/** The phase has moved on past the disputed decision, so only closing as superseded applies. */
	movedOn: boolean
	onBodyChange(value: string): void
	onCloseStands(): void
	onCloseSuperseded(): void
	onReply(): void
	onReturnForChanges(): void
	onSendBack(): void
	open: boolean
	phaseStatus?: PhaseStatus
	reviewerActions: boolean
	skin: DisputeSkin
	viewer: "maker" | "reviewer"
}): ReactNode {
	return (
		<div className={skin.form}>
			<label className={skin.label} htmlFor={`dispute-reply-${disputeId}`}>
				{viewer === "reviewer" ? "Reply to the maker" : "Add to this dispute"}
			</label>
			<textarea
				className={skin.input}
				id={`dispute-reply-${disputeId}`}
				maxLength={2000}
				onChange={e => onBodyChange(e.target.value)}
				onKeyDown={e => {
					if (e.key !== "Enter" || e.repeat || (!e.ctrlKey && !e.metaKey) || busy !== null) return
					e.preventDefault()
					onReply()
				}}
				placeholder={
					viewer === "reviewer" ? "What did the review get wrong, or why does it stand?" : "Answer the reviewer…"
				}
				rows={3}
				value={body}
			/>
			{error ? (
				<p aria-live="polite" className={skin.error} role="alert">
					{error}
				</p>
			) : null}
			<div className={skin.actions}>
				<button className={skin.primary} disabled={busy !== null} onClick={onReply} type="button">
					{busy === "reply" ? "Sending…" : "Reply"}
				</button>
				{open && reviewerActions && movedOn ? (
					<button className={skin.secondary} disabled={busy !== null} onClick={onCloseSuperseded} type="button">
						{busy === "superseded" ? "Closing…" : "Close as superseded"}
					</button>
				) : open && reviewerActions ? (
					<button className={skin.secondary} disabled={busy !== null} onClick={onCloseStands} type="button">
						{busy === "close" ? "Closing…" : "Decision stands"}
					</button>
				) : null}
				{open && reviewerActions && canSendBack && phaseStatus === "rejected" ? (
					<button className={skin.primary} disabled={busy !== null} onClick={onReturnForChanges} type="button">
						{busy === "return" ? "Returning…" : "Return for changes"}
					</button>
				) : null}
				{open && reviewerActions && canSendBack && !movedOn ? (
					<button className={skin.primary} disabled={busy !== null} onClick={onSendBack} type="button">
						{busy === "sendBack" ? "Sending back…" : "Send back for review"}
					</button>
				) : null}
			</div>
		</div>
	)
}
