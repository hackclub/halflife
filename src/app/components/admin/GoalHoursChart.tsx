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
import { fmtHours } from "@/app/components/admin/overview-format"
import { EmptyState } from "@/app/components/ui"
import { GOAL_OPTIONS } from "@/lib/config/goal"
import type { ParticipantGoal } from "@/lib/enums"
import type { GoalDayActivity } from "@/lib/queries/admin-analytics"

/** One line per answer to the goal prompt, in `GOAL_OPTIONS` order. */
const GOAL_LINE_COLOUR: { [_ in ParticipantGoal]: string } = {
	FULL_FUNDING: "var(--color-teal)",
	PARTIAL_FUNDING: "var(--color-coin)",
	PRINTER: "var(--color-accent)",
}

const perUser = (hours: number, users: number) => (users > 0 ? hours / users : 0)

const title = (d: GoalDayActivity) =>
	`${d.day}: ${d.byGoal
		.map(g => `${GOAL_OPTIONS.find(o => o.value === g.goal)?.short ?? g.goal} ${fmtHours(perUser(g.hours, g.users))}`)
		.join(", ")} per person`

/**
 * Journal hours per active user per day, one line per answer to the goal prompt.
 *
 * One axis, unlike `ActivityStrip`: all three lines are the same measure, so they are directly comparable and a shared scale is the whole point. Scaling each to its own maximum would make three groups doing very different amounts look like three groups doing the same, which is the one thing this chart exists to tell apart.
 *
 * The gaps are the other half of the reading. A goal whose line stops is a goal nobody is still working towards, and the totals chart above cannot show that at all, because it adds everyone together.
 *
 * The denominator is the people working towards that goal who logged something that day – the same convention the per-user chart uses, so it is the two read together that answer "who is still here, and are they doing more or less". The head count is on the tooltip, which is where it matters.
 */
export function GoalHoursChart({ days }: { days: GoalDayActivity[] }) {
	if (days.length === 0) return <EmptyState>No hours logged since anyone answered the goal prompt.</EmptyState>

	const plotH = CHART_H - PAD_T - PAD_B

	// A goal nobody worked towards that day has no average to take, so it reads as zero rather than dividing by nobody.
	const lines = GOAL_OPTIONS.map(option => {
		const values = days.map(d => {
			const goal = d.byGoal.find(g => g.goal === option.value)
			return goal ? perUser(goal.hours, goal.users) : 0
		})
		return {
			colour: GOAL_LINE_COLOUR[option.value],
			label: option.short,
			mean: values.reduce((n, v) => n + v, 0) / days.length,
			values,
		}
	})

	// One maximum across all three: the comparison between the lines is the chart. The axis grows to the next round tick above it so the lines share readable gridlines.
	const maxHours = Math.max(1, ...lines.flatMap(l => l.values))
	const axis = niceTicks(maxHours)

	const xOf = (i: number) => (days.length === 1 ? 0.5 : EDGE + (i / (days.length - 1)) * (1 - 2 * EDGE))
	const yFor = (v: number) => PAD_T + plotH - (v / axis.top) * plotH
	/** One segment per pair of points: a `d` attribute cannot carry the percentage x. */
	const segments = (values: number[]) =>
		values.slice(1).map((value, i) => {
			const previous = values[i] ?? value
			return { x1: xOf(i), x2: xOf(i + 1), y1: yFor(previous), y2: yFor(value) }
		})

	const { ticks } = axis
	const labelEvery = Math.max(1, Math.ceil(days.length / 14))
	const first = days[0]?.day
	const last = days.at(-1)?.day
	// One title per day on every line's dot, so hovering any of the three gives the whole day rather than a third of it.

	return (
		<div>
			<p className="hl-hint hl-note--lead">
				{lines.map((line, i) => (
					<span className={i === 0 ? undefined : "ml-4"} key={line.label}>
						<span
							aria-hidden="true"
							className="mr-[0.35rem] inline-block h-[0.15rem] w-[0.7rem] align-middle"
							style={{ background: line.colour }}
						/>
						{line.label} (averaging {fmtHours(line.mean)})
					</span>
				))}
			</p>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start">
				<YAxis caption="h" format={t => fmtHours(t).replace("h", "")} ticks={ticks} yFor={yFor} />

				<div>
					<svg
						aria-label={`Hours per active user per day from ${first} to ${last}, one line per goal: ${lines
							.map(l => `${l.label} peaking at ${fmtHours(Math.max(...l.values))}`)
							.join("; ")}`}
						className="block"
						height={CHART_H}
						role="img"
						width="100%"
					>
						<GridLines ticks={ticks} yFor={yFor} />
						{lines.map(line =>
							segments(line.values).map((segment, i) => (
								<line
									key={`${line.label}-${i}`}
									stroke={line.colour}
									strokeLinecap="round"
									strokeWidth="1.75"
									x1={pct(segment.x1)}
									x2={pct(segment.x2)}
									y1={segment.y1}
									y2={segment.y2}
								/>
							)),
						)}
						{days.map((d, i) =>
							lines.map(line => (
								<circle
									cx={pct(xOf(i))}
									cy={yFor(line.values[i] ?? 0)}
									fill={line.colour}
									key={`${d.day}-${line.label}`}
									r="1.6"
								>
									<title>{title(d)}</title>
								</circle>
							)),
						)}
					</svg>
					<DayAxis days={days} labelEvery={labelEvery} />
				</div>
			</div>
			<p className="hl-hint hl-note hl-note--tight">
				Hours per person who logged something that day, so a line says what one of those people did rather than how many
				there were. All three share one scale, so the lines can be read against each other. A maker who has not answered
				the goal prompt yet is on no line. Days are program-timezone effective dates; hours count journal devlogs only.
			</p>
		</div>
	)
}
