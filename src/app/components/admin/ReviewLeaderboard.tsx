"use client"
import Link from "next/link"
import { useState } from "react"
import { MixBar, OUTCOME_COLOR, Sparkbars } from "@/app/components/admin/ReviewCharts"
import { Badge, EmptyState, Table } from "@/app/components/ui"
import { fmtInt, pctOf } from "@/lib/numbers"
import type { DecisionMix, RevertedReview } from "@/lib/queries/admin-review-metrics"

export interface LeaderboardRow {
	automated: boolean
	claims: number
	daily: number[]
	key: string
	last7: number
	last30: number
	/** "3h ago", worked out on the server so the client never renders a different clock. */
	lastReview: string
	mix: { [window in WindowKey]: DecisionMix }
	name: string
	/** "3d ago" for when it was reverted, worked out on the server like `lastReview`. */
	reverted: (Omit<RevertedReview, "at"> & { ago: string | null })[]
	today: number
	total: number
	turnaround: string
}

const WINDOWS = [
	{ key: "today", label: "Today" },
	{ key: "last7", label: "7 days" },
	{ key: "last30", label: "30 days" },
	{ key: "total", label: "All time" },
] as const
type WindowKey = (typeof WINDOWS)[number]["key"]

const MEDAL = ["var(--color-coin)", "var(--color-ink-muted)", "var(--color-flame)"]

export function RankMark({ rank }: { rank: number | null }) {
	if (rank === null) return <span className="text-(--color-ink-muted)">–</span>
	const medal = MEDAL[rank - 1]
	return medal ? (
		<span
			className="inline-flex size-6 items-center justify-center rounded-full text-[0.75rem] font-extrabold text-white"
			style={{ background: medal }}
		>
			{rank}
		</span>
	) : (
		<span className="inline-flex size-6 items-center justify-center font-bold text-(--color-ink-muted) tabular-nums">
			{rank}
		</span>
	)
}

/**
 * Who reviewed most over a chosen window: the top three as podium cards, then everyone ranked with their recent rhythm and decision mix. Ari's automated decisions are listed last and never ranked.
 */
export function ReviewLeaderboard({ rows }: { rows: LeaderboardRow[] }) {
	const [range, setRange] = useState<WindowKey>("last7")
	if (rows.length === 0) return <EmptyState>No reviews yet.</EmptyState>

	const people = rows
		.filter(r => !r.automated)
		.toSorted((a, b) => b[range] - a[range] || b.total - a.total || a.name.localeCompare(b.name))
	const ranked = people.map(r => ({ ...r, rank: r[range] > 0 ? people.indexOf(r) + 1 : null }))
	const listed = [...ranked, ...rows.filter(r => r.automated).map(r => ({ ...r, rank: null }))]
	const leader = Math.max(1, ...listed.map(r => r[range]))
	const podium = ranked.filter(r => r.rank !== null).slice(0, 3)
	const windowLabel = WINDOWS.find(w => w.key === range)?.label.toLowerCase() ?? ""

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap gap-1" role="tablist">
				{WINDOWS.map(w => (
					<button
						aria-selected={w.key === range}
						className={w.key === range ? "hl-btn hl-btn--primary" : "hl-btn"}
						key={w.key}
						onClick={() => setRange(w.key)}
						role="tab"
						type="button"
					>
						{w.label}
					</button>
				))}
			</div>

			{podium.length > 0 ? (
				<div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))" }}>
					{podium.map(r => (
						<div
							className="flex flex-col gap-2 rounded-lg border-2 bg-(--color-surface-raised) p-3"
							key={r.key}
							style={{ borderColor: MEDAL[(r.rank ?? 1) - 1] }}
						>
							<div className="flex items-center gap-2">
								<RankMark rank={r.rank} />
								<span className="truncate font-extrabold" title={r.key}>
									{r.name}
								</span>
							</div>
							<div className="flex items-baseline gap-2">
								<span className="text-[1.9rem] leading-none font-extrabold tabular-nums">{fmtInt(r[range])}</span>
								<span className="text-[0.78rem] text-(--color-ink-muted)">
									{range === "today"
										? "reviews today"
										: range === "total"
											? "reviews all time"
											: `reviews, ${windowLabel}`}
								</span>
							</div>
							<Sparkbars label={`${r.name}, reviews per day over the last 14 days`} values={r.daily} />
							<MixBar {...r.mix[range]} />
							<div className="flex justify-between text-[0.72rem] text-(--color-ink-muted)">
								<span>{pctOf(r.mix[range].approved, r[range])}% approved</span>
								<span>median {r.turnaround}</span>
							</div>
						</div>
					))}
				</div>
			) : (
				<EmptyState>Nobody has reviewed anything {range === "today" ? "today" : "in this window"} yet.</EmptyState>
			)}

			<Table
				head={[
					"#",
					"Reviewer",
					WINDOWS.find(w => w.key === range)?.label,
					"Last 14 days",
					`Decision mix (${windowLabel})`,
					"Median turnaround",
					"Reverted",
					"Claims",
				]}
			>
				{listed.map(r => (
					<tr key={r.key} style={r[range] === 0 ? { opacity: 0.55 } : undefined}>
						<td>
							<RankMark rank={r.rank} />
						</td>
						<td>
							<div className="font-bold" title={r.key}>
								{r.name}
							</div>
							<div className="text-[0.72rem] text-(--color-ink-muted)">
								{fmtInt(r.total)} total · last {r.lastReview}
							</div>
						</td>
						<td className="min-w-32">
							<div className="flex items-center gap-2">
								<span className="w-8 text-right font-bold tabular-nums">{fmtInt(r[range])}</span>
								<div className="h-2 flex-1 rounded-full bg-(--color-surface-sunken)">
									<div
										className="h-full rounded-full bg-(--color-accent)"
										style={{ width: `${(r[range] / leader) * 100}%` }}
									/>
								</div>
							</div>
						</td>
						<td>
							<Sparkbars label={`${r.name}, reviews per day over the last 14 days`} values={r.daily} />
						</td>
						<td className="min-w-36">
							<MixBar {...r.mix[range]} />
							<div className="mt-1 flex gap-2 text-[0.7rem] tabular-nums">
								<span style={{ color: OUTCOME_COLOR.approved }}>{pctOf(r.mix[range].approved, r[range])}%</span>
								<span style={{ color: OUTCOME_COLOR.returned }}>{pctOf(r.mix[range].returned, r[range])}%</span>
								<span style={{ color: OUTCOME_COLOR.rejected }}>{pctOf(r.mix[range].rejected, r[range])}%</span>
							</div>
						</td>
						<td className="hl-mono">{r.turnaround}</td>
						<td>
							{r.reverted.length > 0 ? (
								<details>
									<summary className="cursor-pointer list-none">
										<Badge tone="warning">{fmtInt(r.reverted.length)}</Badge>
									</summary>
									<ul className="mt-1 flex flex-col gap-0.5 text-[0.72rem]">
										{r.reverted.map((rev, i) => {
											const meta = [rev.phase?.toLowerCase(), rev.ago].filter(Boolean).join(", ")
											return (
												<li key={`${rev.submissionId}-${i}`}>
													<Link className="hl-entity-name" href={`/reviews/${rev.submissionId}`}>
														{rev.project ?? "Untitled project"}
													</Link>
													{meta ? <span className="text-(--color-ink-muted)"> ({meta})</span> : null}
												</li>
											)
										})}
									</ul>
								</details>
							) : (
								<span className="hl-mono">0</span>
							)}
						</td>
						<td className="hl-mono">{fmtInt(r.claims)}</td>
					</tr>
				))}
			</Table>
		</div>
	)
}
