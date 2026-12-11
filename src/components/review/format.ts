/** Fabricate's display formatters (`app/javascript/lib/format.ts`), minus scraps, which Half Life has no counterpart for. */

/** Seconds as approved hours carry them: hours to three decimals. */
export const secondsToHours = (seconds: number): number => Math.round((seconds / 3600) * 1000) / 1000

export function formatDuration(seconds: number | null | undefined): string {
	if (seconds === null || seconds === undefined) return "—"
	const minutes = Math.floor(seconds / 60)
	const h = Math.floor(minutes / 60)
	const m = minutes % 60
	if (h === 0) return `${m}m`
	if (m === 0) return `${h}h`
	return `${h}h ${m}m`
}

/** Reads a time typed as hours and minutes – "2h 30m", "2.5" (hours), "90m", "2:30" – into seconds, or null when it isn't one. */
export function parseDuration(text: string): number | null {
	const s = text.trim().toLowerCase()
	const clock = /^(\d+):([0-5]?\d)$/.exec(s)
	if (clock) return (Number(clock[1]) * 60 + Number(clock[2])) * 60
	if (/^\d*\.?\d+$/.test(s)) return Math.round(Number(s) * 60) * 60
	const parts = /^(?:(\d*\.?\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d*\.?\d+)\s*m(?:ins?|inutes?)?)?$/.exec(s)
	if (!parts || (parts[1] === undefined && parts[2] === undefined)) return null
	return Math.round(Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0)) * 60
}

/** A stored timestamp as the review screen stamps entries with it: medium date, short time. */
export function formatDateTime(iso: string): string {
	return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

export const formatDollars = (amount: number): string => `$${amount.toFixed(2)}`

export const formatHours = (hours: number): string => `${(Math.round(hours * 10) / 10).toFixed(1)}h`

export const ageTone = (days: number): "bad" | "warn" | "ok" => (days >= 7 ? "bad" : days >= 3 ? "warn" : "ok")

const VIDEO = /\.(mp4|webm|mov|m4v)(\?|#|$)/i

export const isVideoUrl = (url: string): boolean => VIDEO.test(url)
