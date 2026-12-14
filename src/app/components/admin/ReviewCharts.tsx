import { CHART_H, DayAxis, EDGE, niceTicks, PAD_B, PAD_T, pct, YAxis } from "@/app/components/admin/chart-geometry"
import { EmptyState } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"
import type { ThroughputDay } from "@/lib/queries/admin-review-metrics"

/** One colour per outcome, shared by every review chart so a colour means the same thing everywhere on the tab. */
export const OUTCOME_COLOR = {
	approved: "var(--color-teal)",
	rejected: "var(--color-flame)",
	returned: "var(--color-coin)",
} as const

/** Open hand-ins by age, fresh to stale. */
export const AGE_BUCKETS = [
	{ color: "var(--color-teal)", label: "< 1d" },
	{ color: "var(--color-coin)", label: "1–3d" },
	{ color: "var(--color-flame)", label: "3–7d" },
	{ color: "var(--color-magenta)", label: "7–30d" },
	{ color: "var(--color-ink-strong)", label: "30d+" },
] as const

function Swatch({ color, line = false }: { color: string; line?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={line ? "inline-block h-[3px] w-[0.9rem] rounded-full" : "inline-block size-[0.7rem] rounded-[2px]"}
			style={{ background: color }}
		/>
	)
}

export function Legend({ items }: { items: { color: string; label: string; line?: boolean }[] }) {
	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.78rem] text-(--color-ink-muted)">
			{items.map(item => (
				<span className="inline-flex items-center gap-[0.4rem]" key={item.label}>
					<Swatch color={item.color} line={item.line} />
					{item.label}
				</span>
			))}
		</div>
	)
}

/**
 * Hand-ins resolved per day, stacked by outcome, with the day's submissions as a tick across each column: a tick above its stack is a day the queue grew, one inside it a day the queue shrank.
 */
export function ReviewFlowChart({ days }: { days: ThroughputDay[] }) {
	if (days.every(d => d.resolved === 0 && d.submitted === 0))
		return <EmptyState>No hand-ins or decisions in this window.</EmptyState>

	const axis = niceTicks(Math.max(...days.map(d => Math.max(d.resolved, d.submitted))), { integer: true })
	const plotH = CHART_H - PAD_T - PAD_B
	const px = (v: number) => (v / axis.top) * plotH
	const yFor = (v: number) => PAD_T + plotH - px(v)
	const resolved = days.reduce((n, d) => n + d.resolved, 0)
	const submitted = days.reduce((n, d) => n + d.submitted, 0)

	return (
		<figure className="m-0 flex flex-col gap-2">
			<Legend
				items={[
					{ color: OUTCOME_COLOR.approved, label: "Approved" },
					{ color: OUTCOME_COLOR.returned, label: "Changes requested" },
					{ color: OUTCOME_COLOR.rejected, label: "Rejected" },
					{ color: "var(--color-ink-strong)", label: "Submitted", line: true },
				]}
			/>
			<div className="flex">
				<YAxis caption="hand-ins" format={fmtInt} ticks={axis.ticks} yFor={yFor} />
				<div
					aria-label={`${fmtInt(submitted)} hand-ins submitted and ${fmtInt(resolved)} resolved over the last ${days.length} days`}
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
								title={`${d.day}: ${fmtInt(d.submitted)} submitted, ${fmtInt(d.resolved)} resolved (${fmtInt(d.approved)} approved, ${fmtInt(d.returned)} changes requested, ${fmtInt(d.rejected)} rejected)`}
							>
								<div className="absolute inset-x-[15%] bottom-0 flex flex-col-reverse overflow-hidden rounded-t-[3px]">
									<div style={{ background: OUTCOME_COLOR.approved, height: px(d.approved) }} />
									<div style={{ background: OUTCOME_COLOR.returned, height: px(d.returned) }} />
									<div style={{ background: OUTCOME_COLOR.rejected, height: px(d.rejected) }} />
								</div>
								{d.submitted > 0 ? (
									<div
										className="absolute inset-x-0 h-[3px] rounded-full bg-(--color-ink-strong)"
										style={{ bottom: px(d.submitted) - 1.5 }}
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

/** One queue's open hand-ins as a single bar split by how long each has waited. A caller whose buckets are not the review ages (fulfilment's day windows) passes its own, so a segment's tooltip names the range it counts. */
export function AgeBar({
	ages,
	buckets = AGE_BUCKETS,
}: {
	ages: readonly number[]
	buckets?: readonly { color: string; label: string }[]
}) {
	const total = ages.reduce((n, a) => n + a, 0)
	if (total === 0) return <div className="h-3 rounded-full bg-(--color-surface-sunken)" />
	return (
		<div className="flex h-3 gap-[2px] overflow-hidden rounded-full">
			{buckets.map((bucket, i) => {
				const count = ages[i] ?? 0
				return count > 0 ? (
					<div
						key={bucket.label}
						style={{ background: bucket.color, flexGrow: count }}
						title={`${bucket.label}: ${fmtInt(count)}`}
					/>
				) : null
			})}
		</div>
	)
}

/** A reviewer's decision mix as a thin bar: approved, changes requested, rejected. */
export function MixBar({ approved, returned, rejected }: { approved: number; returned: number; rejected: number }) {
	const total = approved + returned + rejected
	if (total === 0) return <div className="h-2 rounded-full bg-(--color-surface-sunken)" />
	const parts = [
		{ color: OUTCOME_COLOR.approved, label: "approved", value: approved },
		{ color: OUTCOME_COLOR.returned, label: "changes requested", value: returned },
		{ color: OUTCOME_COLOR.rejected, label: "rejected", value: rejected },
	]
	return (
		<div
			className="flex h-2 gap-px overflow-hidden rounded-full"
			title={parts.map(p => `${Math.round((p.value / total) * 100)}% ${p.label}`).join(", ")}
		>
			{parts.map(p => (p.value > 0 ? <div key={p.label} style={{ background: p.color, flexGrow: p.value }} /> : null))}
		</div>
	)
}

/** Tiny daily columns, oldest first, scaled to the series' own peak. */
export function Sparkbars({ values, label }: { values: readonly number[]; label: string }) {
	const peak = Math.max(1, ...values)
	return (
		<div aria-label={label} className="flex h-6 w-24 items-end gap-px" role="img" title={label}>
			{values.map((v, i) => (
				<div
					className="flex-1 rounded-t-[1px]"
					key={i}
					style={{
						background: v > 0 ? "var(--color-accent)" : "var(--color-surface-sunken)",
						height: v > 0 ? `${Math.max(12, (v / peak) * 100)}%` : "2px",
					}}
				/>
			))}
		</div>
	)
}
