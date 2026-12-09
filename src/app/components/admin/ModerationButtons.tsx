"use client"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { rpc } from "@/lib/rpc/client"

/**
 * The feed-moderation buttons, client-side so they can carry typed RPC actions.
 *
 * The pages that render them are server components, which cannot pass functions to `ActionButton` – these wrappers are the client seam: each button's `action` calls the moderation procedure directly, and the hide buttons keep the reason prompt whose text merges into the body the action receives.
 */

export function PostModerationButton({ hidden, postId }: { hidden: boolean; postId: string }) {
	return hidden ? (
		<ActionButton
			action={() => rpc.admin.restorePost({ id: postId })}
			confirm="Put this reel back in the feed?"
			label="Restore"
		/>
	) : (
		<ActionButton
			action={(body: { reason: string }) => rpc.admin.hidePost({ id: postId, reason: body.reason })}
			confirm="Hide this reel from every feed?"
			label="Hide"
			reasonPrompt="Why is this reel being hidden?"
			tone="danger"
		/>
	)
}

export function CommentModerationButton({ commentId, hidden }: { commentId: string; hidden: boolean }) {
	return hidden ? (
		<ActionButton
			action={() => rpc.admin.restoreComment({ id: commentId })}
			confirm="Put this comment back in the feed?"
			label="Restore"
		/>
	) : (
		<ActionButton
			action={(body: { reason: string }) => rpc.admin.hideComment({ id: commentId, reason: body.reason })}
			confirm="Hide this comment from every feed?"
			label="Hide"
			reasonPrompt="Why is this comment being hidden?"
			tone="danger"
		/>
	)
}

/**
 * The decisions open on one report: hide or restore what it is about, and close it as resolved or dismissed.
 *
 * Closing a report never restores content by itself, so dismissing cannot force a takedown reversal; a hidden comment shows as hidden text here (restoring it lives on the feed page), as it did when the buttons were URL-driven.
 */
export function ReportDecisionButtons({
	gone,
	hidden,
	hideLabel,
	kindLabel,
	reportId,
	status,
	subjectId,
	subjectKind,
}: {
	gone: boolean
	hidden: boolean
	hideLabel: string
	kindLabel: string
	reportId: string
	status: string
	subjectId: string | null
	subjectKind: "comment" | "post" | null
}) {
	return (
		<div className="hl-row">
			{!gone && subjectId ? (
				hidden ? (
					subjectKind === "post" ? (
						<ActionButton
							action={() => rpc.admin.restorePost({ id: subjectId })}
							confirm="Put this reel back in the feed?"
							label="Restore"
						/>
					) : (
						<span className="hl-hint">hidden</span>
					)
				) : (
					<ActionButton
						action={(body: { reason: string }) =>
							subjectKind === "post"
								? rpc.admin.hidePost({ id: subjectId, reason: body.reason })
								: rpc.admin.hideComment({ id: subjectId, reason: body.reason })
						}
						confirm={`${hideLabel} this ${kindLabel}?`}
						label={hideLabel}
						reasonPrompt={`Why is this ${kindLabel} being hidden?`}
						tone="danger"
					/>
				)
			) : null}
			{status === "OPEN" ? (
				<>
					<ActionButton
						action={() => rpc.admin.resolveReport({ id: reportId })}
						confirm="Close this report as reviewed?"
						label="Resolve"
					/>
					<ActionButton
						action={() => rpc.admin.dismissReport({ id: reportId })}
						confirm="Close this report as no violation?"
						label="Dismiss"
					/>
				</>
			) : null}
		</div>
	)
}
