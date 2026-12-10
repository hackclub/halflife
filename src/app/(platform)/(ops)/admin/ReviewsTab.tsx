import Link from "next/link"
import { QueueHistoryChart } from "@/app/components/admin/QueueHistoryChart"
import { AGE_BUCKETS, AgeBar, Legend, OUTCOME_COLOR, ReviewFlowChart } from "@/app/components/admin/ReviewCharts"
import { ReviewLeaderboard } from "@/app/components/admin/ReviewLeaderboard"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { Panel, Stat, Table } from "@/app/components/ui"
import type { Phase } from "@/lib/enums"
import { fmtInt } from "@/lib/numbers"
import { getReviewerMetrics, getReviewGoalMetrics, getReviewQueueMetrics } from "@/lib/queries/admin-review-metrics"
import { requestTime } from "@/lib/request-time"
import { DAY_MS } from "@/lib/time"

const HOUR_MS = 60 * 60 * 1000

/** A wait in the coarsest unit that still reads: minutes, hours, then days. */
const fmtDuration = (ms: number | null): string => {
	if (ms === null) return "—"
	if (ms < HOUR_MS) return `${Math.max(0, Math.round(ms / 60_000))}m`
	if (ms < DAY_MS) return `${(ms / HOUR_MS).toFixed(1)}h`
	return `${(ms / DAY_MS).toFixed(1)}d`
}

const PHASE_LABEL: { [_ in Phase]: string } = { BUILD: "Build", DESIGN: "Design" }

const windowLabel = (days: number) => (days === 1 ? "Today" : `Last ${days} days`)

/** Reviews: who is reviewing, how fast the queues move, and what is waiting. */
export async function ReviewsTab() {
	const now = (await requestTime()).getTime()
	const [queues, reviewers, goal] = await Promise.all([
		getReviewQueueMetrics(),
		getReviewerMetrics(),
		getReviewGoalMetrics(),
	])
	const open = queues.phases.reduce((sum, p) => sum + p.open, 0)
	const claimed = queues.phases.reduce((sum, p) => sum + p.claimed, 0)
	const week = queues.windows.find(w => w.days === 7)
	const month = queues.windows.find(w => w.days === 30)
	const submitted30 = month?.submitted ?? 0
	const resubShare = submitted30 > 0 ? `${Math.round(((month?.resubmitted ?? 0) / submitted30) * 100)}%` : "-"
	const outcomeRows = [
		{ label: "First hand-ins", ...queues.resubmissions.first },
		{ label: "Resubmissions", ...queues.resubmissions.resubmitted },
	]

	return (
		<>
			{goal ? (
				<Panel title={`Team goal: ${fmtInt(goal.target)} reviews`}>
					<div className="hl-row">
						<Stat label="Team reviews" value={`${fmtInt(goal.total)} / ${fmtInt(goal.target)}`} />
						<Stat label="To go" value={fmtInt(Math.max(0, goal.target - goal.total))} />
						<Stat
							label={`Reviewers at ${goal.perReviewer}+`}
							value={fmtInt(goal.reviewers.filter(r => r.total >= goal.perReviewer).length)}
						/>
						<Stat
							label="Time left"
							value={goal.endsAt.getTime() > now ? fmtDuration(goal.endsAt.getTime() - now) : "Ended"}
						/>
					</div>
					<Table head={["#", "Reviewer", "Reviews", `Towards ${goal.perReviewer}`, "To go"]}>
						{goal.reviewers.map(r => (
							<tr key={r.key}>
								<td className="hl-mono">{1 + goal.reviewers.filter(o => o.total > r.total).length}</td>
								<td>{r.name}</td>
								<td className="hl-mono">{fmtInt(r.total)}</td>
								<td className="w-1/3">
									<div className="h-2 overflow-hidden rounded-full bg-(--color-surface-sunken)">
										<div
											className="h-full rounded-full"
											style={{
												background: r.total >= goal.perReviewer ? "var(--color-teal)" : "var(--color-accent)",
												width: `${Math.min(100, (r.total / goal.perReviewer) * 100)}%`,
											}}
										/>
									</div>
								</td>
								<td className="hl-mono">{r.total >= goal.perReviewer ? "Done" : fmtInt(goal.perReviewer - r.total)}</td>
							</tr>
						))}
					</Table>
					<p className="hl-hint hl-note">
						Final-pass decisions since the announcement that still stand, staff (@hackclub.com) left out. A decision the
						reviewer took back and redid counts once. A reviewer needs {goal.perReviewer} for a hoodie.
					</p>
				</Panel>
			) : null}

			<Panel title="Queue, last 28 days">
				<QueueHistoryChart days={queues.queue} />
				<p className="hl-hint hl-note">
					Open hand-ins at the end of each program-timezone day (today: now), rebuilt from when each was handed in and
					resolved. A returned hand-in leaves the queue and its resubmission joins it again.
				</p>
			</Panel>

			<div className="hl-row">
				<Stat label="Open hand-ins" value={fmtInt(open)} />
				<Stat label="Claimed now" value={fmtInt(claimed)} />
				<Stat label="Resolved, 7 days" value={fmtInt(week?.resolved ?? 0)} />
				<Stat label="Median turnaround, 7 days" value={fmtDuration(week?.medianTurnaroundMs ?? null)} />
				<Stat label="Open disputes" value={fmtInt(queues.openDisputes)} />
				<Stat label="Open flags" value={fmtInt(queues.openFlags)} />
			</div>

			<Panel title="Resubmissions">
				<div className="hl-row">
					<Stat label="Resubmitted, 30 days" value={fmtInt(month?.resubmitted ?? 0)} />
					<Stat label="Share of submissions, 30 days" value={resubShare} />
					<Stat label="Open resubmissions" value={fmtInt(queues.resubmissions.open)} />
					<Stat label="Median to resubmit, 30 days" value={fmtDuration(queues.resubmissions.medianResubmitGapMs)} />
				</div>
				<Table head={["Hand-ins resolved, 30 days", "Approved", "Changes requested", "Rejected", "Median turnaround"]}>
					{outcomeRows.map(row => (
						<tr key={row.label}>
							<td>{row.label}</td>
							<td className="hl-mono">{fmtInt(row.approved)}</td>
							<td className="hl-mono">{fmtInt(row.returned)}</td>
							<td className="hl-mono">{fmtInt(row.rejected)}</td>
							<td className="hl-mono">{fmtDuration(row.medianTurnaroundMs)}</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					A resubmission is any hand-in following an earlier one for the same project and phase, the same test as the
					queue&apos;s Resub tag. It is not the submission-budget count (three per phase, with older hand-ins
					grandfathered), so a maker can appear here as resubmitting while still having submissions left. Time to
					resubmit runs from a changes-requested decision to the maker&apos;s next hand-in, median over the
					resubmissions handed in during the last 30 days. The table is hand-ins resolved in the last 30 days, split by
					round.
				</p>
			</Panel>

			<Panel title="Leaderboard">
				<ReviewLeaderboard
					rows={reviewers.map(({ lastReviewAt, medianTurnaroundMs, reverted, ...r }) => ({
						...r,
						lastReview: lastReviewAt ? `${fmtDuration(now - lastReviewAt.getTime())} ago` : "never",
						reverted: reverted.map(({ at, ...rev }) => ({
							...rev,
							ago: at ? `${fmtDuration(now - at.getTime())} ago` : null,
						})),
						turnaround: fmtDuration(medianTurnaroundMs),
					}))}
				/>
				<p className="hl-hint hl-note">
					Final-pass decisions only; first passes move nothing and are left out. Counts and shares are over live
					decisions; reverted is decisions that no longer stand: un-approved or reopened by an admin, reverted in Ari,
					sent back on an upheld dispute, or taken back by the reviewer. Reviewers are keyed by email, so console and
					Ari decisions by one person share a row. Turnaround is hand-in to decision. Claims are live claims on open
					hand-ins.
				</p>
			</Panel>

			<Panel title="Last 28 days">
				<ReviewFlowChart days={queues.daily} />
				<Table
					head={[
						"Window",
						"Submitted",
						"First hand-ins",
						"Resubmissions",
						"Resolved",
						"Approved",
						"Changes requested",
						"Rejected",
						"Median turnaround",
					]}
				>
					{queues.windows.map(w => (
						<tr key={w.days}>
							<td>{windowLabel(w.days)}</td>
							<td className="hl-mono">{fmtInt(w.submitted)}</td>
							<td className="hl-mono">{fmtInt(w.firstSubmitted)}</td>
							<td className="hl-mono">{fmtInt(w.resubmitted)}</td>
							<td className="hl-mono">{fmtInt(w.resolved)}</td>
							<td className="hl-mono">{fmtInt(w.approved)}</td>
							<td className="hl-mono">{fmtInt(w.returned)}</td>
							<td className="hl-mono">{fmtInt(w.rejected)}</td>
							<td className="hl-mono">{fmtDuration(w.medianTurnaroundMs)}</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					Bars are hand-ins resolved that day by outcome; the dark tick is hand-ins submitted that day. Submitted is
					first hand-ins plus resubmissions, split in the table: a resubmission follows an earlier hand-in for the same
					project and phase (see Resubmissions, above). A tick above its bar is a day the queue grew. Days are the
					program timezone&apos;s; hover a day for its counts.
				</p>
			</Panel>

			<div className="hl-overview-pair">
				<div className="hl-overview-pair-cols">
					<Panel actions={<Link href="/reviews">Open the queue</Link>} title="Queues">
						<Legend items={AGE_BUCKETS.map(b => ({ color: b.color, label: b.label }))} />
						{queues.phases.map(p => (
							<div className="flex flex-col gap-[0.4rem] py-2" key={p.phase}>
								<div className="flex items-baseline justify-between gap-3">
									<span className="font-extrabold">{PHASE_LABEL[p.phase]}</span>
									<span className="text-[0.78rem] text-(--color-ink-muted) tabular-nums">
										<b className="text-(--color-ink-strong)">{fmtInt(p.open)}</b> open · {fmtInt(p.resubmissions)}{" "}
										resubmissions · {fmtInt(p.claimed)} claimed · median {fmtDuration(p.medianWaitMs)} · oldest{" "}
										{fmtDuration(p.oldestWaitMs)}
									</span>
								</div>
								<AgeBar ages={p.ages} />
							</div>
						))}
						<p className="hl-hint hl-note">
							Open is every hand-in the /reviews queue lists: unresolved, on a project that still exists. Waits run from
							the hand-in to now; claimed counts live claims only. Resubmissions are the open hand-ins that follow an
							earlier hand-in for the same project and phase. Hover a segment for its count.
						</p>
					</Panel>

					<Panel title="Decisions, 30 days">
						<ShareDonut
							centerLabel="resolved"
							colors={[OUTCOME_COLOR.approved, OUTCOME_COLOR.returned, OUTCOME_COLOR.rejected]}
							empty="No decisions in the last 30 days."
							measure="Hand-ins resolved in the last 30 days by outcome"
							rows={[
								{ label: "Approved", value: month?.approved ?? 0 },
								{ label: "Changes requested", value: month?.returned ?? 0 },
								{ label: "Rejected", value: month?.rejected ?? 0 },
							]}
						/>
					</Panel>
				</div>
			</div>
		</>
	)
}
