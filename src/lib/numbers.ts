/**
 * Rounding for figures a person reads off a chart.
 *
 * These are the numbers that get compared to each other – hours against hours, one funnel step against the one above it – so they are rounded to a fixed precision once, in one place. They were written out inline across the admin queries, the funnel component and the analytics markers, which meant a change to the precision had to be found in three files and got applied to two of them.
 *
 * No `server-only` here: `UserFlowFunnel` renders on the client and uses `pctOf`, so this has to be importable from both sides.
 */

import { round2 } from "@/lib/money"

/** One decimal place. */
export const round1 = (n: number): number => Math.round(n * 10) / 10

/**
 * A share as a percentage to one decimal place – 0.4 of something reads as 40, not 40.00000000000001.
 *
 * `whole === 0` is 0 rather than NaN or Infinity: every caller is a ratio of two headcounts, and an empty stage is a real state rather than an error.
 */
export const pctOf = (part: number, whole: number): number => (whole === 0 ? 0 : round1((part / whole) * 100))

/** Whole people and counts with thousands separators: 1234 -> "1,234". The admin charts each defined this inline until a change to the locale had to be found in four files. */
export const fmtInt = (n: number): string => n.toLocaleString("en-US")

/** Hours, two decimals at most and never a trailing zero: 7.5h, 9h, 9.55h. The programme's one reading of an hours figure. */
export const fmtHours = (h: number): string => `${round2(h)}h`

/** The middle value, or null for none. */
export const median = (values: number[]): number | null => {
	if (values.length === 0) return null
	const sorted = values.toSorted((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** Hours and minutes, the way a person says a sitting's length: 45m, 2h, 2h 30m. */
export const fmtHoursMinutes = (h: number): string => {
	const m = Math.round(h * 60)
	if (m < 60) return `${m}m`
	const hours = Math.floor(m / 60)
	const minutes = m % 60
	return minutes ? `${hours}h ${minutes}m` : `${hours}h`
}
