import type { Route } from "next"
import Link from "next/link"
import { EmptyState } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"

/**
 * One metric as a donut pie: the biggest slices named, the long tail folded into Other. Shared by the continent and country panels, once for users and once for hours – both hand it rows shaped the same way and say which field to cut by.
 */
export function MetricPie({
	title: heading,
	rows,
	pick,
	format,
}: {
	title: string
	rows: { label: string; users: number; hours: number }[]
	pick(row: { label: string; users: number; hours: number }): number
	format(n: number): string
}) {
	const ranked = rows
		.map(r => ({ label: r.label, value: pick(r) }))
		.filter(s => s.value > 0)
		.toSorted((a, b) => b.value - a.value)
	const total = ranked.reduce((n, s) => n + s.value, 0)
	if (total === 0) return <EmptyState>No data yet.</EmptyState>

	// Past six the wedges turn to slivers, so the rest reads as one slice. The legend names the same slices, so the pie and its key never disagree.
	const MAX_SLICES = 6
	const head = ranked.slice(0, MAX_SLICES)
	const tail = ranked.slice(MAX_SLICES)
	const slices =
		tail.length > 0
			? [...head, { label: `Other (${tail.length})`, value: tail.reduce((n, s) => n + s.value, 0) }]
			: head

	const COLORS = [
		"var(--color-accent)",
		"var(--color-teal)",
		"var(--color-coin)",
		"var(--color-flame)",
		"var(--color-magenta)",
		"var(--color-ink-strong)",
		"var(--color-field-edge)",
	]
	const colored = slices.map((s, i) => ({
		...s,
		// Other is always the grey tail, whatever landed in the last slot.
		color: s.label.startsWith("Other (")
			? "var(--color-field-edge)"
			: (COLORS[i % COLORS.length] ?? "var(--color-accent)"),
		pct: (s.value / total) * 100,
	}))
	const only = colored.length === 1 ? colored[0] : undefined

	const R = 88
	const HOLE = 56
	const CX = 100
	const CY = 100
	const point = (radius: number, angleDeg: number) => {
		const a = ((angleDeg - 90) * Math.PI) / 180
		return { x: CX + radius * Math.cos(a), y: CY + radius * Math.sin(a) }
	}

	const wedges: ((typeof colored)[number] & { from: number; sweep: number })[] = []
	let angle = 0
	for (const s of colored) {
		const sweep = (s.value / total) * 360
		wedges.push({ ...s, from: angle, sweep })
		angle += sweep
	}

	const summary = colored
		.slice(0, 3)
		.map(s => `${s.label} ${s.pct.toFixed(1)}%`)
		.join(", ")

	return (
		<figure className="m-0">
			<figcaption className="mb-2 text-center font-extrabold">
				{heading} · {format(total)}
			</figcaption>
			<div className="flex flex-wrap items-center gap-4">
				<svg
					aria-label={`${heading} by share: ${summary}${colored.length > 3 ? ", and more" : ""}`}
					className="size-44 shrink-0"
					role="img"
					viewBox="0 0 200 200"
				>
					{only ? (
						<>
							<circle cx={CX} cy={CY} fill={only.color} r={R} />
							<circle cx={CX} cy={CY} r={HOLE} style={{ fill: "var(--color-surface-raised)" }} />
						</>
					) : (
						wedges.map(w => {
							const to = w.from + w.sweep
							const outerFrom = point(R, w.from)
							const outerTo = point(R, to)
							const innerTo = point(HOLE, to)
							const innerFrom = point(HOLE, w.from)
							const large = w.sweep > 180 ? 1 : 0
							return (
								<path
									d={`M ${outerFrom.x} ${outerFrom.y} A ${R} ${R} 0 ${large} 1 ${outerTo.x} ${outerTo.y} L ${innerTo.x} ${innerTo.y} A ${HOLE} ${HOLE} 0 ${large} 0 ${innerFrom.x} ${innerFrom.y} Z`}
									fill={w.color}
									key={w.label}
									strokeWidth={2}
									style={{ stroke: "var(--color-surface-raised)" }}
								>
									<title>{`${w.label}: ${format(w.value)} (${w.pct.toFixed(1)}%)`}</title>
								</path>
							)
						})
					)}
					<text
						className="fill-(--color-ink-strong) text-[1.35rem] font-extrabold"
						textAnchor="middle"
						x={CX}
						y={CY - 2}
					>
						{format(total)}
					</text>
					<text className="fill-(--color-ink) text-[0.8rem] font-medium" textAnchor="middle" x={CX} y={CY + 20}>
						total {heading.toLowerCase()}
					</text>
				</svg>
				<table className="min-w-40 flex-[1_1_10rem] border-collapse text-[0.82rem] tabular-nums">
					<tbody>
						{colored.map(s => (
							<tr key={s.label}>
								<td className="py-[0.15rem] pr-3 pl-0">
									<span className="inline-flex items-center gap-[0.45rem]">
										<span
											aria-hidden="true"
											className="inline-block size-[0.7rem] shrink-0 rounded-[3px]"
											style={{ background: s.color }}
										/>
										<span className="overflow-hidden text-ellipsis whitespace-nowrap">{s.label}</span>
									</span>
								</td>
								<td className="py-[0.15rem] pr-3 pl-0 text-right whitespace-nowrap">{format(s.value)}</td>
								<td className="py-[0.15rem] text-right whitespace-nowrap">{s.pct.toFixed(1)}%</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</figure>
	)
}

/**
 * One set of named shares as a donut: every slice named in the legend beside it, with its count and its share. Segments are SVG circles rather than a chart dependency – the page's other visuals are hand-rolled the same way – and the figure carries a text summary so the shares do not live in colour alone.
 *
 * Two panels use it: the first-project choice, and the Hack Club Auth identity statuses. It deliberately does not fold a tail into "Other" the way the continent and country pies do – an identity status is a word an operator needs to read, not a sliver to be summarised.
 */
export function ShareDonut({
	rows,
	measure,
	empty,
	colors,
	centerLabel,
}: {
	/** A row with an `href` names its label and count as links, so the legend can show the orders behind each share. */
	rows: { label: string; value: number; detail?: string; href?: Route }[]
	/** What the ring counts, for the figure's accessible name. */
	measure: string
	empty: string
	/** Optional per-slice colors, in row order. Falls back to the default palette. */
	colors?: string[]
	/** When set, the ring's total is written in the middle under this caption. */
	centerLabel?: string
}) {
	const total = rows.reduce((n, r) => n + r.value, 0)
	if (total === 0) return <EmptyState>{empty}</EmptyState>
	const palette = [
		"var(--color-accent)",
		"var(--color-magenta)",
		"var(--color-teal)",
		"var(--color-coin)",
		"var(--color-flame)",
		"var(--color-ink-strong)",
		"var(--color-teal-soft)",
		"var(--color-ink-muted)",
	]
	const R = 15.9155 // 100 / 2π: a share of p% is a dash of p units
	// Segment offsets, computed up front: each slice starts where the last one ended, from path position 0 (3 o'clock). A positive dashoffset does NOT move the start forward – it starts the path that far into the pattern, eating the first segment's opening units (a grey quadrant, in the old code's case) – so the top start comes from the rotate below instead.
	const shares = rows.map(r => (r.value / total) * 100)
	const segments = rows.map((r, i) => ({
		label: r.label,
		share: shares[i] ?? 0,
		start: -shares.slice(0, i).reduce((n, p) => n + p, 0),
	}))
	const summary = rows.map(r => `${r.label} ${Math.round((r.value / total) * 100)}%`).join(", ")
	const hasDetail = rows.some(row => row.detail !== undefined)
	return (
		<div className="flex flex-wrap items-center gap-6">
			<svg
				aria-label={`${measure}${centerLabel ? `, ${fmtInt(total)} ${centerLabel} in total` : ""}: ${summary}`}
				className="size-44 shrink-0"
				role="img"
				viewBox="0 0 42 42"
			>
				<circle cx="21" cy="21" fill="none" r={R} stroke="var(--color-surface-sunken)" strokeWidth="7" />
				{/* The ring starts at 3 o'clock; rotate it so it starts at the top. */}
				<g transform="rotate(-90 21 21)">
					{segments.map((seg, i) => (
						<circle
							cx="21"
							cy="21"
							fill="none"
							key={seg.label}
							r={R}
							stroke={colors?.[i] ?? palette[i % palette.length]}
							strokeDasharray={`${Math.max(seg.share - 0.6, 0)} 100`}
							strokeDashoffset={seg.start}
							strokeWidth="7"
						/>
					))}
				</g>
				{centerLabel ? (
					<>
						<text
							className="fill-(--color-ink-strong) text-[6px] font-extrabold tabular-nums"
							dominantBaseline="middle"
							textAnchor="middle"
							x="21"
							y="19.4"
						>
							{fmtInt(total)}
						</text>
						<text
							className="fill-(--color-ink-muted) text-[2.9px]"
							dominantBaseline="middle"
							textAnchor="middle"
							x="21"
							y="24"
						>
							{centerLabel}
						</text>
					</>
				) : null}
			</svg>
			<table className="border-collapse tabular-nums">
				<tbody>
					{rows.map((row, i) => (
						<tr key={row.label}>
							<td className="py-[0.2rem] pr-3 pl-0">
								<span className="inline-flex items-center gap-2">
									<span
										aria-hidden="true"
										className="size-[0.7rem] shrink-0 rounded-[2px]"
										style={{ background: colors?.[i] ?? palette[i % palette.length] }}
									/>
									{row.href ? (
										<Link className="font-bold hover:underline" href={row.href}>
											{row.label}
										</Link>
									) : (
										<span className="font-bold">{row.label}</span>
									)}
								</span>
							</td>
							{/* A detail, such as a score band, gets a column of its own, so the name reads without its range; the column only exists when some row has one. */}
							{hasDetail ? <td className="py-[0.2rem] pr-3 pl-0 text-(--color-ink-muted)">{row.detail}</td> : null}
							<td className="py-[0.2rem] pr-3 pl-0 text-right">
								{row.href ? (
									<Link className="hover:underline" href={row.href}>
										{fmtInt(row.value)}
									</Link>
								) : (
									fmtInt(row.value)
								)}
							</td>
							<td className="py-[0.2rem] text-right">{Math.round((row.value / total) * 100)}%</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}
