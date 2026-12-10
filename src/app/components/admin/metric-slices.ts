/**
 * Unknown's slice in every location pie: the muted ink, whichever pie and mode (the token carries its own dark lift). By rank alone it was the accent in the users pies and the flame in the hours pies, so the same slice changed colour between the two cuts of a panel. It sits a shade off Other's field-edge grey, so the two residual slices never read as one.
 */
const UNKNOWN_COLOR = "var(--color-ink-muted)"

export interface MetricSlice {
	color: string
	label: string
	pct: number
	value: number
}

/**
 * The slices one metric pie draws, largest first by the picked field. Past six named slices the rest fold into one Other slice, except Unknown: a rank past sixth would fold it there and rename it Other, so it takes the last named slot instead and the slice it displaces joins the tail. Empty when nothing has a value.
 */
export function metricPieSlices(
	rows: { label: string; users: number; hours: number }[],
	pick: (row: { label: string; users: number; hours: number }) => number,
): MetricSlice[] {
	const ranked = rows
		.map(r => ({ label: r.label, value: pick(r) }))
		.filter(s => s.value > 0)
		.toSorted((a, b) => b.value - a.value)
	const total = ranked.reduce((n, s) => n + s.value, 0)
	if (total === 0) return []

	// Past six the wedges turn to slivers, so the rest reads as one slice. The legend names the same slices, so the pie and its key never disagree.
	const MAX_SLICES = 6
	const head = ranked.slice(0, MAX_SLICES)
	const tail = ranked.slice(MAX_SLICES)
	const unknown = tail.find(s => s.label === "Unknown")
	const displaced = head.at(-1)
	const named = unknown && displaced ? [...head.slice(0, -1), unknown] : head
	const folded = unknown && displaced ? [...tail.filter(s => s.label !== "Unknown"), displaced] : tail
	const slices =
		folded.length > 0
			? [...named, { label: `Other (${folded.length})`, value: folded.reduce((n, s) => n + s.value, 0) }]
			: named

	const COLORS = [
		"var(--color-accent)",
		"var(--color-teal)",
		"var(--color-coin)",
		"var(--color-flame)",
		"var(--color-magenta)",
		"var(--color-ink-strong)",
		"var(--color-field-edge)",
	]
	return slices.map((s, i) => {
		if (s.label === "Unknown") return { ...s, color: UNKNOWN_COLOR, pct: (s.value / total) * 100 }
		// Other is always the grey tail, whatever landed in the last palette slot.
		if (s.label.startsWith("Other (")) return { ...s, color: "var(--color-field-edge)", pct: (s.value / total) * 100 }
		return {
			...s,
			color: COLORS[i % COLORS.length] ?? "var(--color-accent)",
			pct: (s.value / total) * 100,
		}
	})
}
