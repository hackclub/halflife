import type { ReactNode } from "react"

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

/** Whole days in a silence of over a week, or null when the gap is shorter (or either end is missing), so no rule is drawn through the list. */
export function gapDays(from: number | null, to: number | null): number | null {
	if (from === null || to === null || to - from < WEEK_MS) return null
	return Math.floor((to - from) / DAY_MS)
}

/**
 * A rule through a dispute timeline saying how long the silence before the next entry was, so what follows a gap reads as after a gap, not as the next breath.
 */
export function DisputeGapDivider({ days, labelClassName }: { days: number; labelClassName: string }): ReactNode {
	return (
		<li aria-hidden="true" className="flex items-center gap-3">
			<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
			<span className={labelClassName}>{days} days later</span>
			<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
		</li>
	)
}
