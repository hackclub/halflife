import type { ReactNode } from "react"
import { DisputeCommentButton } from "@/components/disputes/DisputeCommentButton"
import { formatDateTime } from "@/components/review/format"
import type { ReviewTimelineComment } from "@/lib/review-platform/types"

/**
 * The staff-only comment bubble and section under one entry of the dispute paper: the count button at the right of the entry, and – when expanded – the comments themselves and the little form for adding one.
 *
 * The paper owns the state (which sections are open, the one shared draft, the posting machinery); this component only renders the slice for its entry and reports back through callbacks. Renders nothing at all when the pack carries no timeline comments, as packs saved before they existed do not.
 */
export function DisputePaperComments({
	busy,
	comments,
	draft,
	enabled,
	expanded,
	formOpen,
	isAdmin = false,
	onCancel,
	onDraftChange,
	onOpenForm,
	onPost,
	onRemove,
	onToggle,
	personLabel,
	viewerId,
}: {
	/** Whether a write is running right now, so no second one starts beside it. */
	busy: boolean
	comments: ReviewTimelineComment[]
	draft: string
	/** The pack carries timeline comments at all; without them no comment UI renders. */
	enabled: boolean
	expanded: boolean
	formOpen: boolean
	isAdmin?: boolean
	/** Close the form, collapsing the section again if it holds no comments yet. */
	onCancel(): void
	onDraftChange(value: string): void
	onOpenForm(): void
	onPost(): void
	onRemove(commentId: string): void
	onToggle(): void
	personLabel(id: string | null | undefined, name: string, image?: string | null): ReactNode
	viewerId?: string
}): ReactNode {
	if (!enabled) return null
	return (
		<>
			<div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.25rem" }}>
				<DisputeCommentButton
					count={comments.length}
					expanded={expanded}
					onClick={() => {
						onToggle()
						// Opening a section with no comments yet goes straight to the form; with comments, the form waits behind its Add link below them.
						if (!expanded && comments.length === 0) onOpenForm()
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
				/>
			</div>
			{expanded ? (
				<div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", marginLeft: "1.25rem" }}>
					{comments.map(comment => (
						<div key={comment.id}>
							<p
								className="entry__date"
								style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}
							>
								{personLabel(comment.authorId, comment.authorName, comment.authorImage)} ·{" "}
								{formatDateTime(comment.createdAt)}
								{comment.authorId === viewerId || isAdmin ? (
									<>
										{" · "}
										<button
											onClick={() => onRemove(comment.id)}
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
					{formOpen ? (
						<div className="form mt-[var(--space-1)]" style={{ gap: "0.35rem", marginTop: "-0.4rem" }}>
							<textarea
								aria-label="Internal comment"
								className="field__textarea"
								maxLength={2000}
								onChange={e => onDraftChange(e.target.value)}
								placeholder="Internal comment — reviewers only"
								rows={2}
								style={{ maxWidth: "28rem" }}
								value={draft}
							/>
							<div className="form__actions" style={{ gap: "0.35rem" }}>
								<button
									className="btn btn--ink btn--sm"
									disabled={busy || !draft.trim()}
									onClick={onPost}
									type="button"
								>
									Post comment
								</button>
								<button
									className="btn btn--ghost btn--sm"
									disabled={busy}
									onClick={() => {
										onCancel()
										if (comments.length === 0) onToggle()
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
								onOpenForm()
								onDraftChange("")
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
			) : null}
		</>
	)
}
