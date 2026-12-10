import type { CSSProperties, ReactNode } from "react"

/**
 * The bubble at the left of a dispute entry's meta row: a speech bubble with the comment count, expanding
 * the comments below when clicked. Both kits draw the same bubble; only the dressing differs, so the
 * class or the inline styles arrive as props.
 */
export function DisputeCommentButton({
	className,
	count,
	expanded,
	onClick,
	style,
}: {
	className?: string
	count: number
	expanded: boolean
	onClick(): void
	style?: CSSProperties
}): ReactNode {
	return (
		<button
			aria-expanded={expanded}
			aria-label={`Internal comments (${count})`}
			className={className}
			onClick={onClick}
			style={style}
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
