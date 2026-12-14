"use client"
import { useState } from "react"
import { Sparkbars } from "@/app/components/admin/ReviewCharts"
import { RankMark } from "@/app/components/admin/ReviewLeaderboard"
import { EmptyState, Table } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"

export interface HelpLeaderboardRow {
	/** Closures per day over the last 14 days, oldest first. */
	daily: number[]
	last7: number
	last30: number
	/** "3h ago", worked out on the server so the client never renders a different clock. */
	lastClose: string
	/** Median open-to-close time per window, formatted on the server like `lastClose`. */
	medianClose: { last30: string; last7: string; today: string; total: string }
	name: string
	slackId: string
	today: number
	total: number
}

const WINDOWS = [
	{ key: "today", label: "Today" },
	{ key: "last7", label: "7 days" },
	{ key: "last30", label: "30 days" },
	{ key: "total", label: "All time" },
] as const
type WindowKey = (typeof WINDOWS)[number]["key"]

const MEDAL = ["var(--color-coin)", "var(--color-ink-muted)", "var(--color-flame)"]

/**
 * Who closed other people's tickets most over a chosen window: the top three as podium cards, then everyone ranked
 * with their recent rhythm and how long their closures took. Self-resolutions never appear here – closing your own
 * ticket is not helping anyone – so the author who clicked "I'm all set" is nowhere on this board.
 */
export function HelpLeaderboard({ rows }: { rows: HelpLeaderboardRow[] }) {
	const [range, setRange] = useState<WindowKey>("last7")
	if (rows.length === 0) return <EmptyState>No helper has closed a ticket yet.</EmptyState>

	const ranked = rows
		.toSorted((a, b) => b[range] - a[range] || b.total - a.total || a.name.localeCompare(b.name))
		.map((row, i) => ({ ...row, rank: row[range] > 0 ? i + 1 : null }))
	const leader = Math.max(1, ...ranked.map(r => r[range]))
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
							key={r.slackId}
							style={{ borderColor: MEDAL[(r.rank ?? 1) - 1] }}
						>
							<div className="flex items-center gap-2">
								<RankMark rank={r.rank} />
								<span className="truncate font-extrabold" title={r.slackId}>
									{r.name}
								</span>
							</div>
							<div className="flex items-baseline gap-2">
								<span className="text-[1.9rem] leading-none font-extrabold tabular-nums">{fmtInt(r[range])}</span>
								<span className="text-[0.78rem] text-(--color-ink-muted)">
									{range === "today"
										? "closed today"
										: range === "total"
											? "closed all time"
											: `closed, ${windowLabel}`}
								</span>
							</div>
							<Sparkbars label={`${r.name}, tickets closed per day over the last 14 days`} values={r.daily} />
							<div className="flex justify-between text-[0.72rem] text-(--color-ink-muted)">
								<span>median to close {r.medianClose[range]}</span>
								<span>last {r.lastClose} ago</span>
							</div>
						</div>
					))}
				</div>
			) : (
				<EmptyState>Nobody has closed a ticket {range === "today" ? "today" : "in this window"} yet.</EmptyState>
			)}

			<Table
				head={[
					"#",
					"Helper",
					WINDOWS.find(w => w.key === range)?.label,
					"Last 14 days",
					"Median to close",
					"Last close",
				]}
			>
				{ranked.map(r => (
					<tr key={r.slackId} style={r[range] === 0 ? { opacity: 0.55 } : undefined}>
						<td>
							<RankMark rank={r.rank} />
						</td>
						<td>
							<div className="font-bold" title={r.slackId}>
								{r.name}
							</div>
							<div className="text-[0.72rem] text-(--color-ink-muted)">
								{fmtInt(r.total)} total · last {r.lastClose} ago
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
							<Sparkbars label={`${r.name}, tickets closed per day over the last 14 days`} values={r.daily} />
						</td>
						<td className="hl-mono">{r.medianClose[range]}</td>
						<td className="hl-mono">{r.lastClose} ago</td>
					</tr>
				))}
			</Table>
		</div>
	)
}
