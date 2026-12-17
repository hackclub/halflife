import Link from "next/link"
import { HelpLeaderboard } from "@/app/components/admin/HelpLeaderboard"
import {
	CLOSE_COLOR,
	TICKET_WEEKDAYS,
	TicketFlowChart,
	TicketHeatmap,
	TicketQueueChart,
} from "@/app/components/admin/HelpTicketCharts"
import { AGE_BUCKETS, AgeBar, Legend } from "@/app/components/admin/ReviewCharts"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { EmptyState, Panel, Stat, Table } from "@/app/components/ui"
import { fmtInt, pctOf } from "@/lib/numbers"
import { getHelpTicketOverview } from "@/lib/queries/admin-tickets"
import { requestTime } from "@/lib/request-time"
import { formatAgoMs } from "@/lib/time"

/** The window a figure is read over, in the words the reviews tab uses. */
const windowLabel = (days: number) => (days === 1 ? "Today" : `Last ${days} days`)

/** Help tickets: who is asking, how long questions wait, who closes them, and when they arrive. */
export async function HelpTicketsTab() {
	const now = await requestTime()
	const nowMs = now.getTime()
	const { labelFor, overview, personFor } = await getHelpTicketOverview(now)
	const week = overview.windows.find(w => w.days === 7)
	const month = overview.windows.find(w => w.days === 30)
	const withinHourShare = week && week.closed > 0 ? `${Math.round(pctOf(week.closedWithinHour, week.closed))}%` : "-"
	const topAskers = overview.askers.filter(a => a.opened30 > 0).slice(0, 8)
	const repeatShare = overview.opened30 > 0 ? `${Math.round(pctOf(overview.repeatOpened30, overview.opened30))}%` : "-"
	const speedPeak = Math.max(1, ...overview.closeSpeed.map(b => b.count))

	let peakCount = 0
	let peakLabel = ""
	for (const [rowIndex, row] of overview.heatmap.entries())
		for (const [hour, count] of row.entries())
			if (count > peakCount) {
				peakCount = count
				peakLabel = `${TICKET_WEEKDAYS[rowIndex]} ${String(hour).padStart(2, "0")}:00`
			}

	return (
		<>
			<div className="hl-row">
				<Stat label="Open now, opened last 30 days" value={fmtInt(overview.openNow)} />
				<Stat label="Oldest waiting" value={formatAgoMs(overview.oldestWaitMs)} />
				<Stat label="Opened, 7 days" value={fmtInt(week?.opened ?? 0)} />
				<Stat label="Closed, 7 days" value={fmtInt(week?.closed ?? 0)} />
				<Stat label="Median to close, 7 days" value={formatAgoMs(week?.medianCloseMs ?? null)} />
				<Stat label="Closed within an hour, 7 days" value={withinHourShare} />
			</div>

			<Panel actions={<Link href="/admin/tickets">Open tickets</Link>} title="Queue, last 28 days">
				<TicketQueueChart days={overview.daily} />
				<p className="hl-hint hl-note">
					Tickets opened in the last 30 days and still open at the end of each program-timezone day (today: now),
					rebuilt from when each was opened and resolved. The line starts at zero a month ago by construction: see the
					age panel for why the backlog is windowed.
				</p>
			</Panel>

			<Panel title="Last 28 days">
				<TicketFlowChart days={overview.daily} />
				<Table
					head={[
						"Window",
						"Opened",
						"Closed",
						"By helpers",
						"Self-resolved",
						"Superseded",
						"Stale",
						"Still open",
						"Median to close",
						"Within an hour",
					]}
				>
					{overview.windows.map(w => (
						<tr key={w.days}>
							<td>{windowLabel(w.days)}</td>
							<td className="hl-mono">{fmtInt(w.opened)}</td>
							<td className="hl-mono">{fmtInt(w.closed)}</td>
							<td className="hl-mono">{fmtInt(w.helperClosed)}</td>
							<td className="hl-mono">{fmtInt(w.selfResolved)}</td>
							<td className="hl-mono">{fmtInt(w.closedAsSuperseded)}</td>
							<td className="hl-mono">{fmtInt(w.closedAsStale)}</td>
							<td className="hl-mono">{fmtInt(w.stillOpen)}</td>
							<td className="hl-mono">{formatAgoMs(w.medianCloseMs)}</td>
							<td className="hl-mono">{fmtInt(w.closedWithinHour)}</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					Bars are tickets closed that day, split by who closed them and why, superseded and stale staff closes apart
					from help given; the dark tick is tickets opened that day. A tick above its bar is a day the queue grew.
					&quot;Closed&quot; counts the click that resolved the ticket that day, whenever it was opened; &quot;still
					open&quot; counts tickets opened in the window with no resolution yet. Days are the program timezone&apos;s;
					hover a day for its counts.
				</p>
			</Panel>

			<div className="hl-overview-pair">
				<div className="hl-overview-pair-cols">
					<Panel actions={<Link href="/admin/tickets">Open tickets</Link>} title="Open tickets by age">
						<Legend items={AGE_BUCKETS.map(b => ({ color: b.color, label: b.label }))} />
						<div className="flex flex-col gap-[0.4rem] py-2">
							<div className="flex items-baseline justify-between gap-3">
								<span className="font-extrabold">Recent backlog</span>
								<span className="text-[0.78rem] text-(--color-ink-muted) tabular-nums">
									<b className="text-(--color-ink-strong)">{fmtInt(overview.openNow)}</b> open · median{" "}
									{formatAgoMs(overview.medianWaitMs)} · oldest {formatAgoMs(overview.oldestWaitMs)}
								</span>
							</div>
							<AgeBar ages={overview.ages} />
						</div>
						<p className="hl-hint hl-note">
							Open here means opened in the last 30 days and still unresolved. The tickets table was seeded by
							backfilling the channel&apos;s history, and questions answered in their threads before the resolution
							buttons existed were never marked closed, so an all-time open count would mostly measure that seeding.
							Every unresolved ticket, old included, is still listed under{" "}
							<Link href="/admin/tickets">Help tickets</Link>. Waits run from the question posted to now; hover a
							segment for its count.
						</p>
					</Panel>

					<Panel title="Resolutions, 30 days">
						<ShareDonut
							centerLabel="closed"
							colors={[CLOSE_COLOR.helper, CLOSE_COLOR.self, CLOSE_COLOR.superseded, CLOSE_COLOR.stale]}
							empty="No tickets were closed in the last 30 days."
							measure="Tickets closed in the last 30 days by how they closed"
							rows={[
								{ label: "By helpers", value: month?.helperClosed ?? 0 },
								{ label: "Self-resolved", value: month?.selfResolved ?? 0 },
								{ label: "Closed as superseded", value: month?.closedAsSuperseded ?? 0 },
								{ label: "Closed as stale", value: month?.closedAsStale ?? 0 },
							]}
						/>
					</Panel>
				</div>
			</div>

			<Panel title="How fast tickets closed, 30 days">
				{overview.closed30 === 0 ? (
					<EmptyState>No tickets were closed in the last 30 days.</EmptyState>
				) : (
					<div className="flex flex-col gap-2">
						{overview.closeSpeed.map(bucket => (
							<div className="flex items-center gap-3" key={bucket.label}>
								<span className="w-44 shrink-0 text-[0.82rem]">{bucket.label}</span>
								<div className="h-2 flex-1 overflow-hidden rounded-full bg-(--color-surface-sunken)">
									<div
										className="h-full rounded-full bg-(--color-accent)"
										style={{ width: `${(bucket.count / speedPeak) * 100}%` }}
									/>
								</div>
								<span className="w-24 shrink-0 text-right text-[0.82rem] tabular-nums">
									{fmtInt(bucket.count)} ({Math.round(pctOf(bucket.count, overview.closed30))}%)
								</span>
							</div>
						))}
					</div>
				)}
				<p className="hl-hint hl-note">
					A ticket&apos;s time runs from the question posted in #half-life-help to the click that closed it, over
					tickets closed in the last 30 days. Self-resolved tickets are in here too: an author who finds their own
					answer quickly is a fast close just the same.
				</p>
			</Panel>

			<Panel title="Helpers leaderboard">
				<HelpLeaderboard
					rows={overview.helpers.map(h => ({
						...h,
						lastClose: h.lastClosedAt ? formatAgoMs(nowMs - h.lastClosedAt.getTime()) : "never",
						medianClose: {
							last7: formatAgoMs(h.medianCloseMs.last7),
							last30: formatAgoMs(h.medianCloseMs.last30),
							today: formatAgoMs(h.medianCloseMs.today),
							total: formatAgoMs(h.medianCloseMs.total),
						},
						name: labelFor(h.slackId),
					}))}
				/>
				<p className="hl-hint hl-note">
					Tickets closed by someone other than their author, the same board as the daily summary in Slack.
					Self-resolutions (the author clicking &quot;I&apos;m all set&quot;) are left out: closing your own ticket is
					not helping anyone. Median to close is each helper&apos;s own median over the chosen window.
				</p>
			</Panel>

			<Panel title="When tickets open">
				<TicketHeatmap matrix={overview.heatmap} />
				<p className="hl-hint hl-note">
					Tickets opened in the last 30 days, by weekday and hour in the program timezone.
					{peakCount > 0 ? ` Busiest hour of the week: ${peakLabel}, with ${fmtInt(peakCount)} opened.` : ""} If the
					busy cells keep their hours as the programme runs, that is when a helper&apos;s eye on the channel buys the
					most.
				</p>
			</Panel>

			<Panel title="Who asks">
				<div className="hl-row">
					<Stat label="Askers, 30 days" value={fmtInt(overview.uniqueAskers30)} />
					<Stat label="Repeat asks, 30 days" value={`${fmtInt(overview.repeatOpened30)} (${repeatShare})`} />
					<Stat label="Opened, 30 days" value={fmtInt(overview.opened30)} />
				</div>
				{topAskers.length === 0 ? (
					<EmptyState>No tickets were opened in the last 30 days.</EmptyState>
				) : (
					<Table head={["Asker", "Opened, 30 days", "Still open", "Opened all time", "Last asked"]}>
						{topAskers.map(a => {
							const person = personFor(a.slackId)
							return (
								<tr key={a.slackId}>
									<td>
										{person ? (
											<Link href={`/admin/users/${person.id}`}>{person.name ?? a.slackId}</Link>
										) : (
											<span className="hl-mono">{a.slackId}</span>
										)}
									</td>
									<td className="hl-mono">{fmtInt(a.opened30)}</td>
									<td className="hl-mono">{fmtInt(a.stillOpen30)}</td>
									<td className="hl-mono">{fmtInt(a.openedTotal)}</td>
									<td className="hl-mono">
										{a.lastOpenedAt ? `${formatAgoMs(nowMs - a.lastOpenedAt.getTime())} ago` : "-"}
									</td>
								</tr>
							)
						})}
					</Table>
				)}
				<p className="hl-hint hl-note">
					A repeat ask is a ticket whose author had opened an earlier ticket at any point, so the share counts second
					questions, not second questioners. The table is the busiest askers of the last 30 days; a name with no account
					behind it shows its Slack ID, as on the tickets list.
				</p>
			</Panel>
		</>
	)
}
