import { Fragment } from "react"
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
import type { TicketDay } from "@/lib/help-ticket-overview"
import { fmtInt } from "@/lib/numbers"

/** One colour per way a ticket closes, shared by every help-ticket chart so a colour means the same thing everywhere on the tab. */
export const CLOSE_COLOR = {
	helper: "var(--color-teal)",
	self: "var(--color-coin)",
	stale: "var(--color-ink-muted)",
	superseded: "var(--color-magenta)",
} as const

/** Weekday rows of the heatmap, Monday first, as the builder lays them out. */
export const TICKET_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const

/**
 * Tickets closed per day, stacked by who closed them, with the day's openings as a tick across each column: a tick
 * above its stack is a day the backlog grew, one inside it a day the backlog shrank, as on the review chart.
 */
export function TicketFlowChart({ days }: { days: TicketDay[] }) {
	const closedOn = (d: TicketDay): number => d.helperClosed + d.selfClosed + d.closedAsSuperseded + d.closedAsStale

	if (days.every(d => closedOn(d) === 0 && d.opened === 0))
		return <EmptyState>No tickets opened or closed in this window.</EmptyState>

	const axis = niceTicks(Math.max(...days.map(d => Math.max(closedOn(d), d.opened))), {
		integer: true,
	})
	const plotH = CHART_H - PAD_T - PAD_B
	const px = (v: number) => (v / axis.top) * plotH
	const yFor = (v: number) => PAD_T + plotH - px(v)
	const opened = days.reduce((n, d) => n + d.opened, 0)
	const closed = days.reduce((n, d) => n + closedOn(d), 0)

	return (
		<figure className="m-0 flex flex-col gap-2">
			<Legend
				items={[
					{ color: CLOSE_COLOR.helper, label: "Closed by helpers" },
					{ color: CLOSE_COLOR.self, label: "Self-resolved" },
					{ color: CLOSE_COLOR.superseded, label: "Closed as superseded" },
					{ color: CLOSE_COLOR.stale, label: "Closed as stale" },
					{ color: "var(--color-ink-strong)", label: "Opened", line: true },
				]}
			/>
			<div className="flex">
				<YAxis caption="tickets" format={fmtInt} ticks={axis.ticks} yFor={yFor} />
				<div
					aria-label={`${fmtInt(opened)} tickets opened and ${fmtInt(closed)} closed over the last ${days.length} days`}
					className="relative min-w-0 flex-1"
					role="img"
					style={{ height: `${CHART_H}px` }}
				>
					{axis.ticks.map(tick => (
						<div
							aria-hidden="true"
							className="absolute border-t border-(--color-line-soft)"
							key={tick}
							style={{ left: pct(EDGE), right: pct(EDGE), top: yFor(tick) }}
						/>
					))}
					<div
						className="absolute inset-0 grid"
						style={{
							gap: "1px",
							gridTemplateColumns: `repeat(${days.length}, 1fr)`,
							paddingBottom: PAD_B,
							paddingLeft: pct(EDGE),
							paddingRight: pct(EDGE),
							paddingTop: PAD_T,
						}}
					>
						{days.map(d => (
							<div
								className="relative h-full min-w-0 rounded-[3px] hover:bg-(--color-surface-sunken)/50"
								key={d.day}
								title={`${d.day}: ${fmtInt(d.opened)} opened, ${fmtInt(closedOn(d))} closed (${fmtInt(d.helperClosed)} by helpers, ${fmtInt(d.selfClosed)} self-resolved, ${fmtInt(d.closedAsSuperseded)} superseded, ${fmtInt(d.closedAsStale)} stale)`}
							>
								<div className="absolute inset-x-[15%] bottom-0 flex flex-col-reverse overflow-hidden rounded-t-[3px]">
									<div style={{ background: CLOSE_COLOR.helper, height: px(d.helperClosed) }} />
									<div style={{ background: CLOSE_COLOR.self, height: px(d.selfClosed) }} />
									<div style={{ background: CLOSE_COLOR.superseded, height: px(d.closedAsSuperseded) }} />
									<div style={{ background: CLOSE_COLOR.stale, height: px(d.closedAsStale) }} />
								</div>
								{d.opened > 0 ? (
									<div
										className="absolute inset-x-0 h-[3px] rounded-full bg-(--color-ink-strong)"
										style={{ bottom: px(d.opened) - 1.5 }}
									/>
								) : null}
							</div>
						))}
					</div>
				</div>
			</div>
			<div style={{ paddingLeft: "3.1rem" }}>
				<DayAxis days={days} labelEvery={Math.max(1, Math.ceil(days.length / 10))} />
			</div>
		</figure>
	)
}

/**
 * Recent tickets still open at the end of each day, rebuilt from when each was opened and resolved. The line is the
 * last-30-days backlog the tab defines, so it starts at zero thirty days ago rather than carrying whatever the
 * pre-launch backfill left unresolved.
 */
export function TicketQueueChart({ days }: { days: TicketDay[] }) {
	if (days.every(d => d.openAtEnd === 0))
		return <EmptyState>No opened tickets were waiting on any of these days.</EmptyState>

	const values = days.map(d => d.openAtEnd)
	const colour = "var(--color-accent)"
	const plotH = CHART_H - PAD_T - PAD_B
	const axis = niceTicks(Math.max(...values), { integer: true })
	const xOf = (i: number) => (days.length === 1 ? 0.5 : EDGE + (i / (days.length - 1)) * (1 - 2 * EDGE))
	const yFor = (v: number) => PAD_T + plotH - (v / axis.top) * plotH
	const now = values.at(-1) ?? 0

	return (
		<figure className="m-0 flex flex-col gap-2">
			<Legend items={[{ color: colour, label: "Open, opened in last 30 days", line: true }]} />
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start">
				<YAxis caption="open" format={fmtInt} ticks={axis.ticks} yFor={yFor} />
				<div>
					<svg
						aria-label={`Tickets opened in the last 30 days and still open at the end of each of the last ${days.length} days, ${fmtInt(now)} now`}
						className="block"
						height={CHART_H}
						role="img"
						width="100%"
					>
						<GridLines ticks={axis.ticks} yFor={yFor} />
						{values.slice(1).map((value, i) => (
							<line
								key={`ticket-queue-${days[i]?.day}`}
								stroke={colour}
								strokeLinecap="round"
								strokeWidth="2"
								x1={pct(xOf(i))}
								x2={pct(xOf(i + 1))}
								y1={yFor(values[i] ?? value)}
								y2={yFor(value)}
							/>
						))}
						{values.map((value, i) => (
							<g key={`ticket-queue-dot-${days[i]?.day}`}>
								<circle cx={pct(xOf(i))} cy={yFor(value)} fill={colour} r="3" />
								<circle cx={pct(xOf(i))} cy={yFor(value)} fill="transparent" r="8">
									<title>{`${days[i]?.day}: ${fmtInt(value)} open`}</title>
								</circle>
							</g>
						))}
					</svg>
					<DayAxis days={days} labelEvery={Math.max(1, Math.ceil(days.length / 14))} />
				</div>
			</div>
		</figure>
	)
}

/** When tickets open, by weekday and hour: one cell per hour of the week, darker the busier it is, with a tooltip count. */
export function TicketHeatmap({ matrix }: { matrix: number[][] }) {
	const total = matrix.flat().reduce((n, c) => n + c, 0)
	if (total === 0) return <EmptyState>No tickets were opened in the last 30 days.</EmptyState>

	const peak = Math.max(1, ...matrix.flat())
	let peakLabel = ""
	for (const [rowIndex, row] of matrix.entries())
		for (const [hour, count] of row.entries())
			if (count === peak && !peakLabel) peakLabel = `${TICKET_WEEKDAYS[rowIndex]} ${String(hour).padStart(2, "0")}:00`

	return (
		<figure
			aria-label={`Tickets opened by weekday and hour over the last 30 days. Busiest: ${peakLabel}, ${fmtInt(peak)} opened.`}
			className="m-0"
		>
			<div className="overflow-x-auto">
				<div className="min-w-[32rem]">
					<div
						className="grid items-center gap-[2px] text-[0.6rem] text-(--color-ink-muted)"
						style={{ gridTemplateColumns: "2.2rem repeat(24, 1fr)" }}
					>
						<span aria-hidden="true" />
						{Array.from({ length: 24 }, (_, hour) => (
							<span className="text-center tabular-nums" key={hour}>
								{hour % 6 === 0 ? String(hour).padStart(2, "0") : ""}
							</span>
						))}
						{matrix.map((row, rowIndex) => (
							<Fragment key={TICKET_WEEKDAYS[rowIndex]}>
								<span aria-hidden="true" className="pr-1 text-right">
									{TICKET_WEEKDAYS[rowIndex]}
								</span>
								{row.map((count, hour) => (
									<div
										className="h-4 rounded-[2px]"
										key={`${TICKET_WEEKDAYS[rowIndex]}-${hour}`}
										style={
											count === 0
												? { background: "var(--color-surface-sunken)" }
												: {
														background: "var(--color-accent)",
														opacity: 0.12 + (0.88 * Math.sqrt(count)) / Math.sqrt(peak),
													}
										}
										title={`${TICKET_WEEKDAYS[rowIndex]} ${String(hour).padStart(2, "0")}:00: ${fmtInt(count)} opened`}
									/>
								))}
							</Fragment>
						))}
					</div>
				</div>
			</div>
		</figure>
	)
}
