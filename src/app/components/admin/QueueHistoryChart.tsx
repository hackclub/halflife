import {
	CHART_H,
	DayAxis,
	EDGE,
	GridLines,
	niceTicks,
	PAD_B,
	PAD_T,
	pct,
	YAxis,
} from "@/app/components/admin/chart-geometry"
import { Legend } from "@/app/components/admin/ReviewCharts"
import { EmptyState } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"
import type { QueueDay } from "@/lib/queries/admin-review-metrics"

/** Open hand-ins at the end of each day, per phase and in all, on one count axis. Each dot carries a title for hover, behind a wider transparent hit target. */
export function QueueHistoryChart({ days }: { days: QueueDay[] }) {
	if (days.every(d => d.design + d.build === 0)) return <EmptyState>The queue has been empty all month.</EmptyState>

	const lines = [
		{ colour: "var(--color-ink-strong)", label: "All", values: days.map(d => d.design + d.build) },
		{ colour: "var(--color-series-1)", label: "Design", values: days.map(d => d.design) },
		{ colour: "var(--color-series-2)", label: "Build", values: days.map(d => d.build) },
	]
	const plotH = CHART_H - PAD_T - PAD_B
	const axis = niceTicks(Math.max(...lines.flatMap(l => l.values)), { integer: true })
	const xOf = (i: number) => (days.length === 1 ? 0.5 : EDGE + (i / (days.length - 1)) * (1 - 2 * EDGE))
	const yFor = (v: number) => PAD_T + plotH - (v / axis.top) * plotH
	const now = lines[0]?.values.at(-1) ?? 0

	return (
		<figure className="m-0 flex flex-col gap-2">
			<Legend items={lines.map(l => ({ color: l.colour, label: l.label, line: true }))} />
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start">
				<YAxis caption="open" format={fmtInt} ticks={axis.ticks} yFor={yFor} />
				<div>
					<svg
						aria-label={`Open hand-ins at the end of each of the last ${days.length} days, ${fmtInt(now)} now`}
						className="block"
						height={CHART_H}
						role="img"
						width="100%"
					>
						<GridLines ticks={axis.ticks} yFor={yFor} />
						{lines.map(line =>
							line.values
								.slice(1)
								.map((value, i) => (
									<line
										key={`${line.label}-${i}`}
										stroke={line.colour}
										strokeLinecap="round"
										strokeWidth="2"
										x1={pct(xOf(i))}
										x2={pct(xOf(i + 1))}
										y1={yFor(line.values[i] ?? value)}
										y2={yFor(value)}
									/>
								)),
						)}
						{lines.map(line =>
							line.values.map((value, i) => (
								<g key={`${line.label}-${days[i]?.day}`}>
									<circle cx={pct(xOf(i))} cy={yFor(value)} fill={line.colour} r="3" />
									<circle cx={pct(xOf(i))} cy={yFor(value)} fill="transparent" r="8">
										<title>{`${days[i]?.day}: ${line.label} ${fmtInt(value)}`}</title>
									</circle>
								</g>
							)),
						)}
					</svg>
					<DayAxis days={days} labelEvery={Math.max(1, Math.ceil(days.length / 14))} />
				</div>
			</div>
		</figure>
	)
}
