import type { ReactNode } from "react"

/**
 * The reply box under the dispute paper, and – while the dispute is open – the endings the phase still allows: closing with the decision left standing, returning a rejection for changes, upholding and sending the phase back, or closing as superseded once it has moved on.
 *
 * Every ending asks first, flushes a drafted reply, and only then runs; that machinery stays in the paper, which hands this form zero-argument callbacks.
 */
export function DisputePaperActions({
	busy,
	canSendBack,
	movedOn,
	onCloseStands,
	onCloseSuperseded,
	onReply,
	onReplyChange,
	onReturnForChanges,
	onSendBack,
	open,
	phaseStatus,
	reply,
}: {
	busy: boolean
	canSendBack: boolean
	/** The phase has moved on past the disputed decision, so only closing as superseded applies. */
	movedOn: boolean
	onCloseStands(): void
	onCloseSuperseded(): void
	onReply(): void
	onReplyChange(value: string): void
	onReturnForChanges(): void
	onSendBack(): void
	open: boolean
	/** Where the phase stands now; a return for changes is only offered while it is still rejected. */
	phaseStatus: string
	reply: string
}): ReactNode {
	return (
		<div className="form mt-[var(--space-1)]">
			<textarea
				aria-label="Reply to the maker"
				className="field__textarea"
				onChange={e => onReplyChange(e.target.value)}
				onKeyDown={e => {
					if (e.key !== "Enter" || e.repeat || (!e.ctrlKey && !e.metaKey) || busy) return
					e.preventDefault()
					onReply()
				}}
				placeholder="Reply to the maker"
				style={{ minHeight: "4rem" }}
				value={reply}
			/>
			<div className="form__actions">
				<button className="btn btn--ink btn--sm" disabled={busy || !reply.trim()} onClick={onReply} type="button">
					Reply
				</button>
				{open && movedOn ? (
					<button className="btn btn--ghost btn--sm" disabled={busy} onClick={onCloseSuperseded} type="button">
						Close as superseded
					</button>
				) : open ? (
					<button className="btn btn--ghost btn--sm" disabled={busy} onClick={onCloseStands} type="button">
						Close, decision stands
					</button>
				) : null}
				{open && canSendBack && phaseStatus === "rejected" ? (
					<button className="btn btn--ghost btn--sm" disabled={busy} onClick={onReturnForChanges} type="button">
						Return for changes
					</button>
				) : null}
				{open && canSendBack && !movedOn ? (
					<button className="btn btn--ghost btn--sm" disabled={busy} onClick={onSendBack} type="button">
						Uphold, send back
					</button>
				) : null}
			</div>
		</div>
	)
}
