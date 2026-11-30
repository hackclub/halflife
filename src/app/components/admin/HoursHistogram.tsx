import { fmtHours } from "@/app/components/admin/overview-format"
import { EmptyState, Stat } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"
import type { HoursDistribution } from "@/lib/queries/admin-analytics"

/** A share of a whole. One decimal, because the small bands are where the comparison is worth making. */
const fmtPct = (share: number) => `${(share * 100).toFixed(1)}%`

/**
 * How the cohort's hours are spread, as two measures over each band of hours.
 *
 * The solid bar is the band's share of the accounts, the pale one its share of the hours. Both are drawn against one scale – the largest share either series has – so the pair can be compared directly: where the pale bar tops the solid one, that band holds more of the programme's hours than of its people, and the other way round where it does not. Scaling each series to its own maximum would look tidier and mean nothing, because a band would look hours-heavy purely because hours happen to be spread more evenly than people.
 *
 * The shares, not the counts, are the thing drawn: buckets are unequal by design, so a count bar would say as much about the bucket's width as about the band. The counts are still what is written above each column, because that is the number an operator actually reads off this chart.
 */
export function HoursHistogram({ data }: { data: HoursDistribution }) {
	if (data.withHours === 0) return <EmptyState>No hours logged yet.</EmptyState>

	// Guarded because both shares divide by them: a cohort or a total that somehow came to zero would otherwise put NaN% in every tooltip and a NaN height on every bar, which is worse than a slightly wrong number.
	const accounts = Math.max(data.withHours, 1)
	const totalHours = Math.max(data.totalHours, 0.0001)

	const shares = data.buckets.map(b => ({ byAccounts: b.participants / accounts, byHours: b.hours / totalHours }))
	// One scale across both series, so the taller of the two is always the full height and the comparison holds.
	const scale = Math.max(0.0001, ...shares.flatMap(s => [s.byAccounts, s.byHours]))

	const summary = data.buckets
		.filter(b => b.participants > 0)
		.map(b => `${b.label} hours ${b.participants}`)
		.join(", ")

	return (
		<div>
			{/* Inline gap: `.hl-row` sets its own unlayered gap, which would beat a utility here. */}
			<div className="hl-row mb-[0.9rem]" style={{ gap: "1.25rem" }}>
				<Stat label="Accounts with hours" value={fmtInt(data.withHours)} />
				<Stat label="Median hours" value={data.median === null ? "-" : fmtHours(data.median)} />
				<Stat label="Total hours" value={fmtHours(data.totalHours)} />
			</div>
			<p className="hl-hint hl-note--legend">
				<span
					aria-hidden="true"
					className="mr-[0.35rem] inline-block size-[0.7rem] rounded-[2px] align-baseline bg-(--color-accent)"
				/>
				share of accounts
				{/* Same colour and opacity as the bar itself, so the key and the mark cannot drift apart. */}
				<span
					aria-hidden="true"
					className="mr-[0.35rem] ml-4 inline-block size-[0.7rem] rounded-[2px] align-baseline bg-(--color-magenta) opacity-30"
				/>
				share of hours
			</p>
			<figure className="m-0">
				{/* The plot carries its own height and its columns stretch to fill it. Both are load-bearing: a percentage bar has nothing to resolve against inside an auto-height parent, and `align-items: end` would stop the column growing into one – which is how this chart rendered no bars at all. */}
				<div
					aria-label={`Participants and hours by hours logged: ${summary}`}
					className="grid h-44 gap-x-[3px]"
					role="img"
					style={{ gridTemplateColumns: `repeat(${data.buckets.length}, 1fr)` }}
				>
					{data.buckets.map((b, i) => {
						const share = shares[i] ?? { byAccounts: 0, byHours: 0 }
						return (
							// The tooltip hangs on the whole column rather than on a bar. Both bars are absolutely positioned and the hours one is painted last, so a title on the solid bar would be covered by the translucent one wherever the hours bar is the taller – exactly the half of the chart the tooltip is most worth reading. The column is the common ancestor, so hovering anywhere in it, bars included, reaches the one tooltip.
							<div
								className="flex min-w-0 flex-col"
								key={b.label}
								title={`${b.label}h: ${fmtInt(b.participants)} participants · ${fmtPct(
									share.byAccounts,
								)} of accounts with hours · ${fmtHours(b.hours)}, ${fmtPct(share.byHours)} of all hours`}
							>
								<span
									aria-hidden="true"
									className="pb-[0.55rem] text-center text-[0.7rem] leading-none text-(--color-ink-muted) tabular-nums"
								>
									{b.participants > 0 ? fmtInt(b.participants) : ""}
								</span>
								{/* flex: 1 so the bars take the space the count label does not. Both bars are pinned to the floor and drawn full-width so they overlap; the hours bar sits on top, translucent, so a band that is hours-heavy reads as a pale cap over the solid bar and one that is people-heavy reads as a solid cap over the pale. */}
								<div className="relative min-h-0 flex-1">
									<div
										className="absolute inset-x-0 bottom-0 rounded-t-[3px]"
										style={{
											background: b.participants === 0 ? "var(--color-surface-sunken)" : "var(--color-accent)",
											height: `${(share.byAccounts / scale) * 100}%`,
										}}
									/>
									<div
										aria-hidden="true"
										className="absolute inset-x-0 bottom-0 rounded-t-[3px] bg-(--color-magenta) opacity-30"
										style={{ height: `${(share.byHours / scale) * 100}%` }}
									/>
								</div>
							</div>
						)
					})}
				</div>
				<figcaption
					aria-hidden="true"
					className="mt-[0.3rem] grid gap-x-[3px]"
					style={{ gridTemplateColumns: `repeat(${data.buckets.length}, 1fr)` }}
				>
					{data.buckets.map(b => (
						<span
							className="overflow-hidden text-center text-[0.6rem] text-ellipsis whitespace-nowrap text-(--color-ink-muted)"
							key={b.label}
							title={b.label}
						>
							{b.label}
						</span>
					))}
				</figcaption>
			</figure>
			<p className="hl-hint hl-note">
				Both series share one scale, so a pale bar taller than the solid one means the band holds more of the
				programme&apos;s hours than of its people. Hours count journal devlogs (reviewer-adjusted where set) plus linked
				Hackatime time, the same hours the geography panels total, and a sitting that was both journalled and tracked
				counts once rather than twice. {fmtInt(data.withoutHours)} accounts have no hours at all and are left off the
				chart; hover a bar for both shares.
				{data.overlapUnknownPhases > 0 && (
					<>
						{" "}
						<b>
							{fmtInt(data.overlapUnknownPhases)} phase{data.overlapUnknownPhases === 1 ? "" : "s"} could not have its
							Hackatime overlap measured, so those hours are counted on both sides and every total here reads high by up
							to that much.
						</b>{" "}
						The tracked intervals are cached, and `hackatime-sync` warms them every fifteen minutes.
					</>
				)}
			</p>
		</div>
	)
}
