import { CHART_H, DayAxis, EDGE, niceTicks, PAD_B, PAD_T, pct, YAxis } from "@/app/components/admin/chart-geometry"
import { Legend } from "@/app/components/admin/ReviewCharts"
import { EmptyState } from "@/app/components/ui"
import type { OverviewDay } from "@/lib/fulfillment-overview"
import { fmtInt } from "@/lib/numbers"

/** Fulfilled and cancelled are the columns, placed is the tick, so the tick sits above its column on a day the queue grew. */
const FLOW_COLOR = {
	cancelled: "var(--color-flame)",
	fulfilled: "var(--color-teal)",
} as const

/**
 * Orders per day: the ones that left the queue as a column, split by fulfilled and cancelled, with the day's new orders as a tick across it. A tick above its column is a day the queue grew, one inside it a day the queue shrank, as on the review chart.
 */
export function OrderFlowChart({ days }: { days: OverviewDay[] }) {
	if (days.every(d => d.placed === 0 && d.fulfilled === 0 && d.cancelled === 0))
		return <EmptyState>No orders in the last {days.length} days.</EmptyState>

	const axis = niceTicks(Math.max(...days.map(d => Math.max(d.fulfilled + d.cancelled, d.placed))), { integer: true })
	const plotH = CHART_H - PAD_T - PAD_B
	const px = (v: number) => (v / axis.top) * plotH
	const yFor = (v: number) => PAD_T + plotH - px(v)
	const placed = days.reduce((n, d) => n + d.placed, 0)
	const fulfilled = days.reduce((n, d) => n + d.fulfilled, 0)
	const cancelled = days.reduce((n, d) => n + d.cancelled, 0)

	return (
		<figure className="m-0 flex flex-col gap-2">
			<Legend
				items={[
					{ color: FLOW_COLOR.fulfilled, label: "Fulfilled" },
					{ color: FLOW_COLOR.cancelled, label: "Cancelled by participant" },
					{ color: "var(--color-ink-strong)", label: "Placed", line: true },
				]}
			/>
			<div className="flex">
				<YAxis caption="orders" format={fmtInt} ticks={axis.ticks} yFor={yFor} />
				<div
					aria-label={`${fmtInt(placed)} orders placed, ${fmtInt(fulfilled)} fulfilled and ${fmtInt(cancelled)} cancelled over the last ${days.length} days`}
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
								title={`${d.day}: ${fmtInt(d.placed)} placed, ${fmtInt(d.fulfilled)} fulfilled, ${fmtInt(d.cancelled)} cancelled`}
							>
								<div className="absolute inset-x-[15%] bottom-0 flex flex-col-reverse overflow-hidden rounded-t-[3px]">
									<div style={{ background: FLOW_COLOR.fulfilled, height: px(d.fulfilled) }} />
									<div style={{ background: FLOW_COLOR.cancelled, height: px(d.cancelled) }} />
								</div>
								{d.placed > 0 ? (
									<div
										className="absolute inset-x-0 h-[3px] rounded-full bg-(--color-ink-strong)"
										style={{ bottom: px(d.placed) - 1.5 }}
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
