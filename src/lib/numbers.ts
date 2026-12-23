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

/** A percentage to one decimal: 40 -> "40.0%". For a share already computed as a percentage (see `pctOf`). */
export const fmtPct = (pct: number): string => `${pct.toFixed(1)}%`

/** Whole people and counts with thousands separators: 1234 -> "1,234". The admin charts each defined this inline until a change to the locale had to be found in four files. */
export const fmtInt = (n: number): string => n.toLocaleString("en-US")

/**
 * A count and its regular noun: `1 coin`, `1,234 coins`.
 *
 * The `n === 1 ? "" : "s"` suffix was inlined at some thirty sites; irregulars (person/people,
 * body/bodies) stay written out where they are, since a helper that regularises them would lie.
 */
export const plural = (n: number, word: string): string => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`

/** Hours, two decimals at most and never a trailing zero: 7.5h, 9h, 9.55h. The programme's one reading of an hours figure. */
export const fmtHours = (h: number): string => `${round2(h)}h`

/** The middle value, or null for none. */
export const median = (values: number[]): number | null => {
	if (values.length === 0) return null
	const sorted = values.toSorted((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** The nearest-rank percentile: the smallest value with at least `percent`% of the set at or below it, or null for none. */
export const percentile = (values: number[], percent: number): number | null =>
	values.toSorted((a, b) => a - b)[Math.ceil((values.length * percent) / 100) - 1] ?? null

/**
 * A byte count as a person reads it: `512 B`, `1.5 KB`, `12 MB`, `1.2 TB`.
 *
 * Three copies of this existed (1024-based, decimal, and one stopping at GB), so the same file read
 * three sizes depending on the surface. One decimal under ten of a unit, none above, as the uploads
 * page already drew it.
 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
	if (bytes < 1024) return `${bytes} B`
	const units = ["KB", "MB", "GB", "TB", "PB"]
	let value = bytes / 1024
	let unit = units[0] ?? "KB"
	for (let i = 1; i < units.length && value >= 1024; i++) {
		value /= 1024
		unit = units[i] ?? unit
	}
	return `${value.toFixed(value >= 10 ? 0 : 1)} ${unit}`
}

/** Hours and minutes, the way a person says a sitting's length: 45m, 2h, 2h 30m. */
export const fmtHoursMinutes = (h: number): string => {
	const m = Math.round(h * 60)
	if (m < 60) return `${m}m`
	const hours = Math.floor(m / 60)
	const minutes = m % 60
	return minutes ? `${hours}h ${minutes}m` : `${hours}h`
}
