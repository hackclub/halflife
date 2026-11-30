import { CHART_H, EDGE, GridLines, niceTicks, PAD_B, PAD_T, pct, YAxis } from "@/app/components/admin/chart-geometry"
import { fmtHours } from "@/app/components/admin/overview-format"
import { EmptyState } from "@/app/components/ui"
import { Phase } from "@/lib/enums"
import { fmtInt } from "@/lib/numbers"
import type { WeekHoursCluster, WeekProjectCluster } from "@/lib/queries/admin-journey"

/** The four columns every cluster is split into, in the order they are drawn. */
const PROJECT_KIND = [
	{ colour: "var(--color-magenta)", key: "starter", label: "Starter project" },
	{ colour: "var(--color-accent)", key: "tier1", label: "Custom, tier 1" },
	{ colour: "var(--color-teal)", key: "tier2", label: "Custom, tier 2" },
	{ colour: "var(--color-coin)", key: "tier3", label: "Custom, tier 3" },
] as const

/** A week of the season as either per-week chart draws it. */
interface WeekColumn {
	label: string
	phase: Phase | null
	week: number
}

/** What a week is called in a tooltip – the theme alone does not say whether it is the design half or the build half. */
const weekNameOf = (week: WeekColumn) =>
	week.phase === Phase.DESIGN
		? `${week.label} design week`
		: week.phase === Phase.BUILD
			? `${week.label} build week`
			: "Warm-up"

/**
 * The season's two halves, as spans of columns to label beneath the axis.
 *
 * Read off the columns rather than assumed: they are contiguous in week order, so a phase's first index and its count are all the grid needs, and a season with a different number of design or build weeks still labels itself correctly.
 */
function seasonBands(weeks: WeekColumn[]) {
	return [
		{ phase: null, text: "warm-up" },
		{ phase: Phase.DESIGN, text: "design · weeks 1-5" },
		{ phase: Phase.BUILD, text: "build · weeks 6-10" },
	]
		.map(band => ({
			...band,
			at: weeks.findIndex(week => week.phase === band.phase),
			span: weeks.filter(week => week.phase === band.phase).length,
		}))
		.filter(band => band.span > 0)
}

/** The four kinds, as the swatch-and-label row both per-week charts put above their plot. */
function ProjectKindLegend() {
	return (
		<p className="hl-hint hl-note--lead">
			{PROJECT_KIND.map((kind, i) => (
				<span className={i === 0 ? undefined : "ml-4"} key={kind.key}>
					<span
						aria-hidden="true"
						className="mr-[0.35rem] inline-block size-[0.7rem] rounded-[2px] align-middle"
						style={{ background: kind.colour }}
					/>
					{kind.label}
				</span>
			))}
		</p>
	)
}

/** The theme names and the season bands under the plot, one grid cell per column so a label lands under its own bars. */
function WeekAxisLabels({ weeks }: { weeks: WeekColumn[] }) {
	return (
		<>
			<div
				className="mt-1 grid text-center text-[0.6rem] text-(--color-ink-muted)"
				style={{
					gridTemplateColumns: `repeat(${weeks.length}, 1fr)`,
					paddingLeft: pct(EDGE),
					paddingRight: pct(EDGE),
				}}
			>
				{weeks.map(week => (
					<div className="wrap-anywhere" key={week.week}>
						{week.label}
					</div>
				))}
			</div>
			<div
				className="mt-[2px] grid text-center text-[0.58rem] text-(--color-ink-muted)"
				style={{
					gridTemplateColumns: `repeat(${weeks.length}, 1fr)`,
					paddingLeft: pct(EDGE),
					paddingRight: pct(EDGE),
				}}
			>
				{seasonBands(weeks).map(band => (
					<div key={band.text} style={{ gridColumn: `${band.at + 1} / span ${band.span}` }}>
						{band.text}
					</div>
				))}
			</div>
		</>
	)
}

/**
 * One column cluster per week, each split into the four kinds of project.
 *
 * The clusters are the warm-up import and then the ten weeks, and those ten are five themes twice – so a cluster is labelled with the theme and the band beneath it names the half of the season, because "PCBs" is week 1 and week 6 and only the band says which. A project is counted in both of its theme's weeks, which is what it is for.
 *
 * Bars are drawn in pixels like the line charts and for the same reason: the axis labels are HTML in a grid of one cell per cluster, and only a fixed stride puts each label under its own bars.
 */
export function ProjectsByWeekChart({ weeks }: { weeks: WeekProjectCluster[] }) {
	const totals = weeks.map(week => PROJECT_KIND.reduce((n, kind) => n + week[kind.key], 0))
	if (totals.every(t => t === 0)) return <EmptyState>No project has been started yet.</EmptyState>

	const plotH = CHART_H - PAD_T - PAD_B
	// Four bars to a cluster, sized as shares of the stride so the labels – one grid cell per cluster – still land under their own bars at any panel width.
	const stride = (1 - 2 * EDGE) / weeks.length
	// The four bars take most of a cluster and the rest is the gutter between clusters. The gaps inside a cluster are shares of the cluster rather than of the whole width: eleven clusters leave a stride under a tenth of the width, so a gap sized against the width would be wider than the bars it is meant to separate.
	const CLUSTER_FILL = 0.62
	const BAR_GAP_SHARE = 0.12
	const clusterW = CLUSTER_FILL * stride
	const BAR_GAP = clusterW * BAR_GAP_SHARE
	const barW = (clusterW - (PROJECT_KIND.length - 1) * BAR_GAP) / PROJECT_KIND.length

	// These are counts, so the axis is in whole projects and every gridline is a multiple of the step. The tallest mark is one kind's bar, never the week's four added together – they stand side by side and are never drawn as one column, so sizing to the sum put a week of 280-high bars against a top of 560. Four is the floor, so a near-empty chart still has a grid to read against.
	const tallest = Math.max(1, ...weeks.flatMap(week => PROJECT_KIND.map(kind => week[kind.key])))
	const axis = niceTicks(Math.max(4, tallest), { integer: true })
	const { ticks } = axis

	const yFor = (v: number) => PAD_T + plotH - (v / axis.top) * plotH
	const centreOf = (i: number) => EDGE + (i + 0.5) * stride

	return (
		<div>
			<ProjectKindLegend />
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start">
				<YAxis caption="projects" format={fmtInt} ticks={ticks} yFor={yFor} />

				<div>
					<svg
						aria-label={`Projects being built for each week: ${weeks
							.map((week, i) => `${weekNameOf(week)} ${fmtInt(totals[i] ?? 0)}`)
							.join(", ")}`}
						className="block"
						height={CHART_H}
						role="img"
						width="100%"
					>
						<GridLines ticks={ticks} yFor={yFor} />
						{weeks.map((week, i) =>
							PROJECT_KIND.map((kind, k) => {
								const count = week[kind.key]
								if (count === 0) return null
								const top = yFor(count)
								return (
									<rect
										fill={kind.colour}
										height={PAD_T + plotH - top}
										key={`${week.week}-${kind.key}`}
										width={pct(barW)}
										x={pct(centreOf(i) - clusterW / 2 + k * (barW + BAR_GAP))}
										y={top}
									>
										<title>{`${weekNameOf(week)} · ${kind.label}: ${fmtInt(count)}`}</title>
									</rect>
								)
							}),
						)}
					</svg>
					<WeekAxisLabels weeks={weeks} />
				</div>
			</div>
			<p className="hl-hint hl-note hl-note--tight">
				Their stage, by the week that stage runs in: a project is in a week&apos;s column once that phase has been
				handed in, and appears in both of its theme&apos;s weeks only when it has reached both stages. Design months
				before the build is a different piece of work. A project that has been described and not yet handed in is in no
				column, because no week is funding anything for it yet. The tier is the reviewer&apos;s once they have set one,
				and what the maker asked for until then; a starter project is its own column because picking one locks the
				request to Tier 1.
			</p>
		</div>
	)
}

/**
 * One stacked column per week, each split into the four kinds of project.
 *
 * The companion to the projects chart and deliberately the same shape: same eleven columns, same order of the four kinds, same bands beneath the axis. One says how many projects are in each stage, this says how much work they are – so they are read side by side rather than one instead of the other.
 *
 * Stacked rather than four bars to a cluster, because the question here is the week's total and how it splits, not four separate totals. That is also what makes the two charts worth having both: a cluster of four bars answers "how does starter compare with tier 3 here", and a stack answers "which week is carrying the work, and whose".
 *
 * Both charts attribute by phase, so a project's build week is its build work in each: the same threshold decides when a project appears in the projects chart and when its hours start counting here.
 */
export function HoursByWeekChart({ weeks }: { weeks: WeekHoursCluster[] }) {
	const totals = weeks.map(week => PROJECT_KIND.reduce((n, kind) => n + week[kind.key], 0))
	if (totals.every(t => t === 0)) return <EmptyState>No hours have been logged yet.</EmptyState>

	const plotH = CHART_H - PAD_T - PAD_B
	// One bar per week rather than four: the stack is one column, so it takes most of the stride and the rest is the gutter between weeks.
	const stride = (1 - 2 * EDGE) / weeks.length
	const barW = 0.62 * stride

	const axis = niceTicks(Math.max(...totals))
	const { ticks } = axis

	const yFor = (v: number) => PAD_T + plotH - (v / axis.top) * plotH
	const centreOf = (i: number) => EDGE + (i + 0.5) * stride

	return (
		<div>
			<ProjectKindLegend />
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start">
				<YAxis caption="hours" format={t => fmtHours(t).replace("h", "")} ticks={ticks} yFor={yFor} />

				<div>
					<svg
						aria-label={`Hours logged for each week: ${weeks
							.map((week, i) => `${weekNameOf(week)} ${fmtHours(totals[i] ?? 0)}`)
							.join(", ")}`}
						className="block"
						height={CHART_H}
						role="img"
						width="100%"
					>
						<GridLines ticks={ticks} yFor={yFor} />
						{weeks.map((week, i) => {
							// Stacked from the floor up in legend order, so a segment's colour is findable without reading the tooltip. Each rect spans its own band of the stack: the running total before it is the bottom edge, after it the top.
							let stacked = 0
							return PROJECT_KIND.map(kind => {
								const value = week[kind.key]
								if (value === 0) return null
								const bottom = yFor(stacked)
								stacked += value
								const top = yFor(stacked)
								return (
									<rect
										fill={kind.colour}
										height={bottom - top}
										key={`${week.week}-${kind.key}`}
										width={pct(barW)}
										x={pct(centreOf(i) - barW / 2)}
										y={top}
									>
										<title>{`${weekNameOf(week)} · ${kind.label}: ${fmtHours(value)}`}</title>
									</rect>
								)
							})
						})}
						{/* The week's total above its column. The stack answers the shape; this answers "how much", which is the number a reader would otherwise have to add up from the tooltips. Skipped at zero, where there is no bar to sit above and a row of "0h" would only add noise. */}
						{weeks.map((week, i) => {
							const total = totals[i] ?? 0
							if (total === 0) return null
							return (
								<text
									className="tabular-nums"
									fill="var(--color-ink-muted)"
									fontSize="0.6rem"
									key={`hlab-${week.week}`}
									textAnchor="middle"
									x={pct(centreOf(i))}
									y={yFor(total) - 4}
								>
									{fmtHours(total)}
								</text>
							)
						})}
					</svg>
					<WeekAxisLabels weeks={weeks} />
				</div>
			</div>
			<p className="hl-hint hl-note hl-note--tight">
				Hours logged for each week, attributed to the phase they were logged in, so a week&apos;s column is its own part
				of its projects, not their whole story, and every hour is counted once. The same projects the chart above
				counts, read as work rather than as headcount; a week can be busy there and flat here when its projects are
				named but nothing has been logged against them yet. Hours are the ledger&apos;s, so a session that was both
				journalled and tracked counts once.
			</p>
		</div>
	)
}
