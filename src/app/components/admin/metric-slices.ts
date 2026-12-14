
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
 * The slices one metric pie draws, largest first by the picked field. Colour follows the label, not the rank: the assignment is worked out from both fields of the rows as handed in (the same rows feed the users and hours pies of a panel), so Americas is its colour in both continent pies and each country is its colour in both country pies, whatever either cut ranks it. Past six named slices the rest fold into one Other slice – unless only one slice is left past six, which keeps its own name rather than reading Other (1) – except Unknown: a rank past sixth would fold it there and rename it Other, so it takes the last named slot instead and the slice it displaces joins the tail (keeping its name too, when it is left alone there). Every Other slice, named or folded, is the field-edge grey. Empty when nothing has a value.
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

	// Past six the wedges turn to slivers, so the rest reads as one slice – but a lone slice past six is no sliver problem, so it keeps its name instead of becoming Other (1). The legend names the same slices, so the pie and its key never disagree.
	const MAX_SLICES = 6
	const head = ranked.slice(0, MAX_SLICES)
	const tail = ranked.slice(MAX_SLICES)
	const unknown = tail.find(s => s.label === "Unknown")
	const displaced = head.at(-1)
	const named = unknown && displaced ? [...head.slice(0, -1), unknown] : head
	const folded = unknown && displaced ? [...tail.filter(s => s.label !== "Unknown"), displaced] : tail
	const slices =
		folded.length > 1
			? [...named, { label: `Other (${folded.length})`, value: folded.reduce((n, s) => n + s.value, 0) }]
			: [...named, ...folded]

	const COLORS = [
		"var(--color-accent)",
		"var(--color-teal)",
		"var(--color-coin)",
		"var(--color-flame)",
		"var(--color-magenta)",
		"var(--color-ink-strong)",
		"var(--color-series-6)",
		"var(--color-teal-soft)",
	]

	// One colour per label, from the label's combined standing in the two fields the panel cuts by: summed users and hours ranks, name breaking ties. Only labels in the top six of either field can be drawn, plus the seventh, which is drawn when it is the only slice past six – so only they take a slot, and a label far down both lists must not push a drawn label onto another colour in one pie but not the other. The rows are the same for both pies, so the map is too.
	const restRows = rows.filter(r => r.label !== "Unknown")
	const rankBy = (field: "hours" | "users") =>
		new Map(
			[...restRows]
				.toSorted((a, b) => b[field] - a[field] || a.label.localeCompare(b.label))
				.map((r, i) => [r.label, i]),
		)
	const usersRank = rankBy("users")
	const hoursRank = rankBy("hours")
	const colorByLabel = new Map(
		restRows
			.filter(
				r =>
					(usersRank.get(r.label) ?? Number.POSITIVE_INFINITY) < MAX_SLICES + 1
					|| (hoursRank.get(r.label) ?? Number.POSITIVE_INFINITY) < MAX_SLICES + 1,
			)
			.toSorted(
				(a, b) =>
					(usersRank.get(a.label) ?? 0)
						+ (hoursRank.get(a.label) ?? 0)
						- ((usersRank.get(b.label) ?? 0) + (hoursRank.get(b.label) ?? 0)) || a.label.localeCompare(b.label),
			)
			.map((r, i) => [r.label, COLORS[i % COLORS.length] ?? "var(--color-accent)"]),
	)

	// The share stays unrounded here: it sizes the arcs, and rounding to one decimal would collapse a
	// slice under 0.05% to nothing. Display rounds through fmtPct.
	return slices.map(s => {
		// Other is always the grey residual – the folded tail and the region itself called Other alike – so the continent pies' Other matches the country pies' Other (n), in both cuts of each panel.
		const color =
			s.label === "Unknown"
				? UNKNOWN_COLOR
				: s.label === "Other" || s.label.startsWith("Other (")
					? "var(--color-field-edge)"
					: (colorByLabel.get(s.label) ?? "var(--color-accent)")
		return { ...s, color, pct: (s.value / total) * 100 }
	})
}
