import Link from "next/link"
import { QueueHistoryChart } from "@/app/components/admin/QueueHistoryChart"
import { AGE_BUCKETS, AgeBar, Legend, OUTCOME_COLOR, ReviewFlowChart } from "@/app/components/admin/ReviewCharts"
import { ReviewLeaderboard } from "@/app/components/admin/ReviewLeaderboard"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { Panel, Stat, Table } from "@/app/components/ui"
import { FIRST_REVIEW_TARGET_DAYS } from "@/lib/config/review-goal"
import { formatDeadline } from "@/lib/deadline"
import type { Phase } from "@/lib/enums"
import { fmtInt } from "@/lib/numbers"
import { getProgramSettings } from "@/lib/program"
import { fmtDay } from "@/lib/projects"
import {
	getReviewerMetrics,
	getReviewGoalMetrics,
	getReviewQueueMetrics,
	type ReviewCheckpoint,
	type ReviewGoalMetrics,
} from "@/lib/queries/admin-review-metrics"
import { requestTime } from "@/lib/request-time"
import { listReviewerTallies } from "@/lib/review-platform/reviewers"
import { calendarDay, formatAgoMs } from "@/lib/time"

const PHASE_LABEL: { [_ in Phase]: string } = { BUILD: "Build", DESIGN: "Design" }

const windowLabel = (days: number) => (days === 1 ? "Today" : `Last ${days} days`)

const timeLeft = (endsAt: Date, now: number) => (endsAt.getTime() > now ? formatAgoMs(endsAt.getTime() - now) : "Ended")

/** A progress bar out of `max`, teal once it is reached. */
function Bar({ max, value }: { max: number; value: number }) {
	return (
		<div className="h-2 overflow-hidden rounded-full bg-(--color-surface-sunken)">
			<div
				className="h-full rounded-full"
				style={{
					background: value >= max ? "var(--color-teal)" : "var(--color-accent)",
					width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%`,
				}}
			/>
		</div>
	)
}

/** A push's queue checkpoint: how many of the hand-ins waiting at the time have been decided, and the ones still waiting, folded away. */
function CheckpointBody({ checkpoint, now }: { checkpoint: ReviewCheckpoint; now: number }) {
	const { at, done, endsAt, lastDay, phase, remaining, timeZone, total } = checkpoint
	const what = phase ? `${PHASE_LABEL[phase].toLowerCase()} hand-in` : "hand-in"
	return (
		<div className="hl-stack hl-stack--tight">
			<h3 style={{ fontSize: "0.95rem", margin: 0 }}>
				Every {what} in the queue at {formatDeadline(at, timeZone, "short")}, reviewed by the end of {fmtDay(lastDay)}
			</h3>
			<div className="hl-row">
				<Stat label="Reviewed" value={`${fmtInt(done)} / ${fmtInt(total)}`} />
				<Stat label="To go" value={fmtInt(remaining.length)} />
				<Stat label="Time left" value={timeLeft(endsAt, now)} />
			</div>
			<Bar max={total} value={done} />
			{remaining.length > 0 ? (
				<details>
					<summary className="cursor-pointer">Still to review ({fmtInt(remaining.length)})</summary>
					<Table head={["Project", "Phase", "Handed in", "Waiting"]}>
						{remaining.map(r => (
							<tr key={r.id}>
								<td>
									<Link className="hl-entity-name" href={`/reviews/${r.id}`}>
										{r.project}
									</Link>
								</td>
								<td>{PHASE_LABEL[r.phase]}</td>
								<td>{fmtDay(calendarDay(r.handedInAt, timeZone))}</td>
								<td className="hl-mono">{formatAgoMs(now - r.handedInAt.getTime())}</td>
							</tr>
						))}
					</Table>
				</details>
			) : null}
		</div>
	)
}

/**
 * One review push's stats and per-reviewer table. A push with no target or incentive leaves those columns out, and its bars run against the busiest reviewer.
 *
 * `earned` is the reviewers who already reached an earlier push's incentive; when given, a Reward column says what this push earns each of them.
 */
function PushBody({ earned, goal, now }: { earned?: Set<string>; goal: ReviewGoalMetrics; now: number }) {
	const { perReviewer, reward, target } = goal
	const barMax = perReviewer ?? Math.max(1, ...goal.reviewers.map(r => r.total))
	const showReward = Boolean(perReviewer && earned && earned.size > 0)
	return (
		<>
			<div className="hl-row">
				<Stat label="Team reviews" value={target ? `${fmtInt(goal.total)} / ${fmtInt(target)}` : fmtInt(goal.total)} />
				{target ? <Stat label="To go" value={fmtInt(Math.max(0, target - goal.total))} /> : null}
				{perReviewer ? (
					<Stat
						label={`Reviewers at ${perReviewer}+`}
						value={fmtInt(goal.reviewers.filter(r => r.total >= perReviewer).length)}
					/>
				) : (
					<Stat label="Reviewers" value={fmtInt(goal.reviewers.length)} />
				)}
				<Stat label="Time left" value={timeLeft(goal.endsAt, now)} />
			</div>
			{goal.checkpoint ? <CheckpointBody checkpoint={goal.checkpoint} now={now} /> : null}
			<Table
				head={[
					"#",
					"Reviewer",
					"Reviews",
					perReviewer ? `Towards ${perReviewer}` : "Share of the busiest",
					...(perReviewer ? ["To go"] : []),
					...(showReward ? ["Reward"] : []),
				]}
			>
				{goal.reviewers.map(r => (
					<tr key={r.key}>
						<td className="hl-mono">{1 + goal.reviewers.filter(o => o.total > r.total).length}</td>
						<td>{r.name}</td>
						<td className="hl-mono">{fmtInt(r.total)}</td>
						<td className="w-1/3">
							<Bar max={barMax} value={r.total} />
						</td>
						{perReviewer ? (
							<td className="hl-mono">{r.total >= perReviewer ? "Done" : fmtInt(perReviewer - r.total)}</td>
						) : null}
						{showReward ? <td>{earned?.has(r.key) ? "Embroidery" : "Hoodie"}</td> : null}
					</tr>
				))}
			</Table>
			<p className="hl-hint hl-note">
				Final-pass decisions in the push&apos;s window that still stand, staff (@hackclub.com) left out. A decision the
				reviewer took back and redid counts once.
				{perReviewer && reward ? ` ${perReviewer} earns ${reward}.` : null}
				{goal.checkpoint
					? " A checkpoint hand-in counts as reviewed once it has a decision, whatever the outcome; one whose decision was undone is waiting again."
					: null}
			</p>
		</>
	)
}

/** Reviews: who is reviewing, how fast the queues move, and what is waiting. */
export async function ReviewsTab() {
	const now = (await requestTime()).getTime()
	const [queues, reviewers, [current, ...past], tallies, { programTimezone }] = await Promise.all([
		getReviewQueueMetrics(),
		getReviewerMetrics(),
		getReviewGoalMetrics(),
		listReviewerTallies(),
		getProgramSettings(),
	])
	// Whoever reached an earlier push's incentive already has its reward, so this push's earns them the follow-on.
	const earned = new Set(
		past.flatMap(goal =>
			goal.reviewers.filter(r => goal.perReviewer !== undefined && r.total >= goal.perReviewer).map(r => r.key),
		),
	)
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
			{current ? (
				<Panel title={current.title}>
					<PushBody earned={earned} goal={current} now={now} />
				</Panel>
			) : null}
			{past.map(goal => (
				<details className="hl-panel hl-stack hl-stack--tight" key={goal.title}>
					<summary className="cursor-pointer" style={{ fontSize: "1.05rem", fontWeight: 700 }}>
						{goal.title}
						<span className="hl-hint"> · ended {fmtDay(goal.lastDay)}</span>
					</summary>
					<PushBody goal={goal} now={now} />
				</details>
			))}

			<Panel title="Since sign-off">
				<Table head={["Reviewer", "Signed off", "Since sign-off", "All reviews"]}>
					{tallies.map(r => (
						<tr key={r.id}>
							<td>{r.name}</td>
							<td>{r.signedOffAt ? fmtDay(calendarDay(r.signedOffAt, programTimezone)) : "Not yet"}</td>
							<td className="hl-mono">{r.signedOffAt ? fmtInt(r.sinceSignOff) : "-"}</td>
							<td className="hl-mono">{fmtInt(r.total)}</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					Final-pass decisions by everyone holding the reviewer or trusted role, admins left out, voided reviews left
					out. Signing off is the trusted role, granted on the user&apos;s admin page; the grant date is the sign-off
					date.
				</p>
			</Panel>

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
				<Stat label="Median turnaround, 7 days" value={formatAgoMs(week?.medianTurnaroundMs ?? null)} />
				<Stat label="Open disputes" value={fmtInt(queues.openDisputes)} />
				<Stat label="Open flags" value={fmtInt(queues.openFlags)} />
			</div>

			<Panel title="Resubmissions">
				<div className="hl-row">
					<Stat label="Resubmitted, 30 days" value={fmtInt(month?.resubmitted ?? 0)} />
					<Stat label="Share of submissions, 30 days" value={resubShare} />
					<Stat label="Open resubmissions" value={fmtInt(queues.resubmissions.open)} />
					<Stat label="Median to resubmit, 30 days" value={formatAgoMs(queues.resubmissions.medianResubmitGapMs)} />
				</div>
				<Table head={["Hand-ins resolved, 30 days", "Approved", "Changes requested", "Rejected", "Median turnaround"]}>
					{outcomeRows.map(row => (
						<tr key={row.label}>
							<td>{row.label}</td>
							<td className="hl-mono">{fmtInt(row.approved)}</td>
							<td className="hl-mono">{fmtInt(row.returned)}</td>
							<td className="hl-mono">{fmtInt(row.rejected)}</td>
							<td className="hl-mono">{formatAgoMs(row.medianTurnaroundMs)}</td>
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
						lastReview: lastReviewAt ? `${formatAgoMs(now - lastReviewAt.getTime())} ago` : "never",
						reverted: reverted.map(({ at, ...rev }) => ({
							...rev,
							ago: at ? `${formatAgoMs(now - at.getTime())} ago` : null,
						})),
						turnaround: formatAgoMs(medianTurnaroundMs),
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
							<td className="hl-mono">{formatAgoMs(w.medianTurnaroundMs)}</td>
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
										resubmissions · {fmtInt(p.claimed)} claimed · median {formatAgoMs(p.medianWaitMs)} · oldest{" "}
										{formatAgoMs(p.oldestWaitMs)} · first median {formatAgoMs(p.firstMedianWaitMs)} · first P90{" "}
										{formatAgoMs(p.firstP90WaitMs)} · {fmtInt(p.firstOverTarget)} first past {FIRST_REVIEW_TARGET_DAYS}d
									</span>
								</div>
								<AgeBar ages={p.ages} />
							</div>
						))}
						<p className="hl-hint hl-note">
							Open is every hand-in the /reviews queue lists: unresolved, on a project that still exists. Waits run from
							the hand-in to now; claimed counts live claims only. Resubmissions are the open hand-ins that follow an
							earlier hand-in for the same project and phase. First median and P90 are first hand-ins only, and past{" "}
							{FIRST_REVIEW_TARGET_DAYS}d counts those first hand-ins already waiting at least the first-review target.
							Hover a segment for its count.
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
