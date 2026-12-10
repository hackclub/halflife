import type { ReactNode } from "react"
import type { DisputeInternalComment, DisputeSkin } from "@/components/disputes/DisputeThread"
import { fmtDateTime } from "@/lib/projects"

/**
 * The staff-only comment bubble and section under one thread entry: the count button in the entry's meta row, and – when expanded – the comments themselves and the little form for adding one.
 *
 * The thread owns the state (which sections are open, the one shared draft, the posting machinery); this component only renders the slice for its entry and reports back through callbacks. Only rendered when the caller passed internal comments at all (reviewer surfaces), so the maker's page can never show them.
 */
export function DisputeEntryComments({
	busy,
	comments,
	draft,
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
	posting,
	skin,
	viewerId,
}: {
	/** Whether anything is posting right now, so no second write starts beside it. */
	busy: boolean
	comments: DisputeInternalComment[]
	draft: string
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
	/** Whether this entry's comment is the one posting. */
	posting: boolean
	skin: DisputeSkin
	viewerId?: string | null
}): ReactNode {
	return (
		<>
			<div className="flex justify-end">
				<button
					aria-expanded={expanded}
					aria-label={`Internal comments (${comments.length})`}
					className="hl-comment-bubble"
					onClick={() => {
						onToggle()
						// Opening a section with no comments yet goes straight to the form; with comments, the form waits behind its Add link below them.
						if (!expanded && comments.length === 0) onOpenForm()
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
					<span>{comments.length}</span>
				</button>
			</div>
			{expanded ? (
				<div className="hl-dispute-comments">
					{comments.map(comment => (
						<div key={comment.id}>
							<span className={`${skin.meta} flex flex-wrap items-center gap-2`} style={{ gap: "0.25rem" }}>
								{personLabel(comment.authorId, comment.authorName, comment.authorImage)} ·{" "}
								{fmtDateTime(comment.createdAt)}
								{comment.authorId === viewerId || isAdmin ? (
									<>
										{" · "}
										<button
											className="hl-quiet-link"
											disabled={busy}
											onClick={() => onRemove(comment.id)}
											type="button"
										>
											remove
										</button>
									</>
								) : null}
							</span>
							<p className={skin.body}>{comment.body}</p>
						</div>
					))}
					{formOpen ? (
						<div className={skin.form} style={{ gap: "0.35rem", marginTop: "-0.4rem" }}>
							<textarea
								aria-label="Internal comment"
								className={skin.input}
								maxLength={2000}
								onChange={e => onDraftChange(e.target.value)}
								placeholder="Internal comment — reviewers only"
								rows={2}
								style={{ maxWidth: "28rem" }}
								value={draft}
							/>
							<div className={skin.actions} style={{ gap: "0.35rem" }}>
								<button className={skin.primary} disabled={busy || !draft.trim()} onClick={onPost} type="button">
									{posting ? "Posting…" : "Post comment"}
								</button>
								<button
									className={skin.secondary}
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
							className={`${skin.meta} underline`}
							onClick={() => {
								onOpenForm()
								onDraftChange("")
							}}
							style={{ alignSelf: "flex-start" }}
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
