import Link from "next/link"
import { EmptyState, Panel, Stat, Table } from "@/app/components/ui"
import { formatUtcDateTime } from "@/lib/deadline"
import type { Phase } from "@/lib/enums"
import { fmtInt, pctOf } from "@/lib/numbers"
import { getReviewerMetrics, getReviewQueueMetrics } from "@/lib/queries/admin-review-metrics"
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

/** Reviews: the queues as they stand, how fast they move, and what each reviewer has done. */
export async function ReviewsTab() {
	const [queues, reviewers] = await Promise.all([getReviewQueueMetrics(), getReviewerMetrics()])
	const open = queues.phases.reduce((sum, p) => sum + p.open, 0)
	const claimed = queues.phases.reduce((sum, p) => sum + p.claimed, 0)
	const week = queues.windows.find(w => w.days === 7)

	return (
		<>
			<div className="hl-row">
				<Stat label="Open hand-ins" value={fmtInt(open)} />
				<Stat label="Claimed now" value={fmtInt(claimed)} />
				<Stat label="Resolved, 7 days" value={fmtInt(week?.resolved ?? 0)} />
				<Stat label="Median turnaround, 7 days" value={fmtDuration(week?.medianTurnaroundMs ?? null)} />
				<Stat label="Open disputes" value={fmtInt(queues.openDisputes)} />
				<Stat label="Open flags" value={fmtInt(queues.openFlags)} />
			</div>

			<Panel actions={<Link href="/reviews">Open the queue</Link>} title="Queues">
				<Table head={["Queue", "Open", "Claimed", "< 1d", "1–3d", "3–7d", "7d+", "Median wait", "Oldest"]}>
					{queues.phases.map(p => (
						<tr key={p.phase}>
							<td>{PHASE_LABEL[p.phase]}</td>
							<td className="hl-mono">{fmtInt(p.open)}</td>
							<td className="hl-mono">{fmtInt(p.claimed)}</td>
							{(["<1d", "1-3d", "3-7d", "7d+"] as const).map((bucket, i) => (
								<td className="hl-mono" key={bucket}>
									{fmtInt(p.ages[i] ?? 0)}
								</td>
							))}
							<td className="hl-mono">{fmtDuration(p.medianWaitMs)}</td>
							<td className="hl-mono">{fmtDuration(p.oldestWaitMs)}</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					Open is every hand-in the /reviews queue lists: unresolved, on a project that still exists. Waits run from the
					hand-in to now; claimed counts live claims only.
				</p>
			</Panel>

			<Panel title="Throughput">
				<Table
					head={["Window", "Submitted", "Resolved", "Approved", "Changes requested", "Rejected", "Median turnaround"]}
				>
					{queues.windows.map(w => (
						<tr key={w.days}>
							<td>{windowLabel(w.days)}</td>
							<td className="hl-mono">{fmtInt(w.submitted)}</td>
							<td className="hl-mono">{fmtInt(w.resolved)}</td>
							<td className="hl-mono">{fmtInt(w.approved)}</td>
							<td className="hl-mono">{fmtInt(w.returned)}</td>
							<td className="hl-mono">{fmtInt(w.rejected)}</td>
							<td className="hl-mono">{fmtDuration(w.medianTurnaroundMs)}</td>
						</tr>
					))}
				</Table>
				<Table head={["Day", "Submitted", "Resolved", "Net"]}>
					{queues.daily.map(d => (
						<tr key={d.day}>
							<td className="hl-mono">{d.day}</td>
							<td className="hl-mono">{fmtInt(d.submitted)}</td>
							<td className="hl-mono">{fmtInt(d.resolved)}</td>
							<td className="hl-mono">
								{d.submitted - d.resolved > 0 ? "+" : ""}
								{fmtInt(d.submitted - d.resolved)}
							</td>
						</tr>
					))}
				</Table>
				<p className="hl-hint hl-note">
					Submitted counts every hand-in, resubmissions included; resolved counts hand-ins closed by a decision.
					Turnaround is a resolved hand-in&apos;s submit-to-decision time. Days are the program timezone&apos;s; a
					positive net means the queue grew that day.
				</p>
			</Panel>

			<Panel title="Reviewers">
				{reviewers.length === 0 ? (
					<EmptyState>No reviews yet.</EmptyState>
				) : (
					<Table
						head={[
							"Reviewer",
							"Today",
							"7 days",
							"30 days",
							"All time",
							"Approved",
							"Changes",
							"Rejected",
							"Reverted",
							"Median turnaround",
							"Claims",
							"Last review",
						]}
					>
						{reviewers.map(r => (
							<tr key={r.key}>
								<td title={r.key}>{r.name}</td>
								<td className="hl-mono">{fmtInt(r.today)}</td>
								<td className="hl-mono">{fmtInt(r.last7)}</td>
								<td className="hl-mono">{fmtInt(r.last30)}</td>
								<td className="hl-mono">{fmtInt(r.total)}</td>
								<td className="hl-mono">{pctOf(r.approved, r.total)}%</td>
								<td className="hl-mono">{pctOf(r.returned, r.total)}%</td>
								<td className="hl-mono">{pctOf(r.rejected, r.total)}%</td>
								<td className="hl-mono">{fmtInt(r.reverted)}</td>
								<td className="hl-mono">{fmtDuration(r.medianTurnaroundMs)}</td>
								<td className="hl-mono">{fmtInt(r.claims)}</td>
								<td className="hl-mono">{r.lastReviewAt ? formatUtcDateTime(r.lastReviewAt) : "—"}</td>
							</tr>
						))}
					</Table>
				)}
				<p className="hl-hint hl-note">
					Final-pass decisions only; first passes move nothing and are left out. Counts and shares are over live
					decisions; reverted is decisions later un-approved or reverted in Ari. Reviewers are keyed by email, so
					console and Ari decisions by one person share a row. Turnaround is hand-in to decision. Claims are live claims
					on open hand-ins.
				</p>
			</Panel>
		</>
	)
}
