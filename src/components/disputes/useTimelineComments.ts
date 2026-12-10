"use client"

import { useState } from "react"

/**
 * The staff-only comment state shared by the dispute thread and the dispute paper: which entries' comment
 * sections are expanded, which entry's form is open, and the one draft they share.
 *
 * Expanded sections start as every entry that already has comments, and posting keeps its section open
 * (only the form closes). Opening a section collapses any other open section that has no comments yet, so
 * empty comment threads don't pile up open forms. Each surface hands in its counts by entry key
 * (`KIND:id`); the hook owns the rest.
 */
export function useTimelineComments(commentCounts: { [_: string]: number }): {
	commentDraft: string
	commentFormOpen: string | null
	commentOpen: ReadonlySet<string>
	setCommentDraft(value: string): void
	setCommentFormOpen(key: string | null): void
	toggleComment(key: string): void
} {
	const [commentOpen, setCommentOpen] = useState<ReadonlySet<string>>(
		() =>
			new Set(
				Object.entries(commentCounts)
					.filter(([, count]) => count > 0)
					.map(([key]) => key),
			),
	)
	const [commentFormOpen, setCommentFormOpen] = useState<string | null>(null)
	const [commentDraft, setCommentDraft] = useState("")
	const toggleComment = (key: string): void =>
		setCommentOpen(prev => {
			const next = new Set(prev)
			if (next.has(key)) next.delete(key)
			else {
				for (const openKey of next) if ((commentCounts[openKey] ?? 0) === 0) next.delete(openKey)
				next.add(key)
			}
			return next
		})
	return { commentDraft, commentFormOpen, commentOpen, setCommentDraft, setCommentFormOpen, toggleComment }
}
