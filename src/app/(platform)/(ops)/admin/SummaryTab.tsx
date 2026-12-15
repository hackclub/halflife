import Link from "next/link"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { EmptyState, Panel, Stat, Table } from "@/app/components/ui"
import { getProgrammeNps } from "@/lib/airtable/nps"
import type { ReviewResult } from "@/lib/enums"
import {
	CURRENT_NPS_ROUND,
	combineNpsSummaries,
	NPS_ROUNDS,
	type NpsRound,
	npsRoundLabel,
	RECENT_NPS_DAYS,
} from "@/lib/nps"
import { fmtInt } from "@/lib/numbers"
import { getAdminCounters, getDailyActiveUsers } from "@/lib/queries/admin-analytics"
import { countOpenDisputes } from "@/lib/queries/admin-disputes"
import { countContentReports } from "@/lib/queries/admin-moderation"
import { getProjectReviewStatuses, getReviewerStats } from "@/lib/queries/admin-reviews"
import { countRecentHelpTickets } from "@/lib/queries/admin-tickets"

/** An NPS keeps its sign, so a positive score reads as positive rather than as an unsigned count. */
const fmtNps = (score: number | null) => (score === null ? "-" : score > 0 ? `+${score}` : String(score))

/** Every round, newest first. Which rounds exist is the registry's call in lib/nps, so a new round joins the combined box below by joining that list – nothing here names a round. */
const DISPLAY_ROUNDS: readonly NpsRound[] = NPS_ROUNDS.toReversed()

/** Outcome wording, the same one a maker is told in lib/notifications. */
const RESULT_LABEL: { [_ in ReviewResult]: string } = {
	APPROVED: "Approved",
	REJECTED: "Rejected",
	RETURNED: "Changes requested",
}

/** Summary: what needs attention, the headline figures, NPS and reviewer activity. Only its own queries run when this tab is open. */
export async function SummaryTab() {
	const [
		counters,
		roundSummaries,
		activeUsers,
		projectReviewStatuses,
		reviewer,
		reportCounts,
		openDisputes,
		ticketCounts,
	] = await Promise.all([
		getAdminCounters(),
		Promise.all(DISPLAY_ROUNDS.map(round => getProgrammeNps(round))),
		getDailyActiveUsers(),
		getProjectReviewStatuses(),
		getReviewerStats(),
		countContentReports(),
		countOpenDisputes(),
		countRecentHelpTickets(),
	])

	/** Each round's summary by round. The current round's drives the donut and the recent figure; every round gets a line in the combined box. */
	const npsByRound = new Map(DISPLAY_ROUNDS.map((round, index) => [round, roundSummaries[index]]))
	const nps = npsByRound.get(CURRENT_NPS_ROUND) ?? null

	/** Every round pooled into one all-time score, for the line under the rounds. */
	const allTime = combineNpsSummaries(roundSummaries)

	return (
		<>
			{/* The figures sit beside the work waiting on staff once the summary is wide enough for both; below that they keep their own row. */}
			<div className="hl-overview-band">
				<Panel title="Needs attention">
					<nav aria-label="Work waiting on staff" className="hl-attention">
						<Link data-zero={counters.pendingOrders === 0 ? "true" : undefined} href="/admin/fulfillment">
							<strong>{fmtInt(counters.pendingOrders)}</strong>
							<span>orders to fulfil</span>
						</Link>
						<Link data-zero={counters.pendingReviews === 0 ? "true" : undefined} href="/reviews">
							<strong>{fmtInt(counters.pendingReviews)}</strong>
							<span>projects awaiting review</span>
						</Link>
						<Link data-zero={reportCounts.OPEN === 0 ? "true" : undefined} href="/admin/reports">
							<strong>{fmtInt(reportCounts.OPEN)}</strong>
							<span>open reports</span>
						</Link>
						<Link data-zero={openDisputes === 0 ? "true" : undefined} href="/admin/disputes">
							<strong>{fmtInt(openDisputes)}</strong>
							<span>open disputes</span>
						</Link>
						<Link data-zero={ticketCounts.open === 0 ? "true" : undefined} href="/admin/tickets">
							<strong>{fmtInt(ticketCounts.open)}</strong>
							<span>open help tickets in the last 7 days</span>
						</Link>
					</nav>
				</Panel>

				<div className="hl-row hl-overview-figures">
					<Stat label="Participants" value={counters.participants} />
					<Stat label="Active today" value={activeUsers.today} />
					<Stat label="Printers earned" value={counters.shipped} />
				</div>
			</div>

			{/* The two panels sit side by side once the summary is wide enough for both; below that they stack. */}
			<div className="hl-overview-pair">
				<div className="hl-overview-pair-cols">
					<Panel
						actions={<span className="hl-hint hl-note--inline">from the dashboard prompt</span>}
						title={`Net Promoter Score, ${npsRoundLabel(CURRENT_NPS_ROUND)}`}
					>
						{nps === null ? (
							<EmptyState>NPS is unavailable: Airtable is not configured or did not answer.</EmptyState>
						) : nps.responses === 0 ? (
							<EmptyState>Nobody has answered {npsRoundLabel(CURRENT_NPS_ROUND)} yet.</EmptyState>
						) : (
							<div className="flex flex-wrap items-center justify-between gap-6">
								<ShareDonut
									centerLabel="responses"
									colors={["var(--color-teal)", "var(--color-coin)", "var(--color-flame)"]}
									empty="No NPS answers yet."
									measure="NPS answers"
									rows={[
										{ detail: "9-10", label: "Promoters", value: nps.promoters },
										{ detail: "7-8", label: "Passives", value: nps.passives },
										{ detail: "0-6", label: "Detractors", value: nps.detractors },
									]}
								/>
								<div className="grid gap-4">
									<Stat label={`Last ${RECENT_NPS_DAYS} days`} value={fmtNps(nps.recent.score)} />
									{/* Every round's overall score in one box, one line per round newest first, then all of them pooled. */}
									<div className="hl-stat grid gap-3">
										{DISPLAY_ROUNDS.map(round => (
											<div key={round}>
												<div className="hl-stat-value">{fmtNps(npsByRound.get(round)?.score ?? null)}</div>
												<div className="hl-stat-label">{npsRoundLabel(round)}</div>
											</div>
										))}
										<div>
											<div className="hl-stat-value">{fmtNps(allTime.score)}</div>
											<div className="hl-stat-label">All time</div>
										</div>
									</div>
								</div>
							</div>
						)}
						<p className="hl-hint hl-note">
							Promoters score 9 or 10, passives 7 or 8 and detractors 0 to 6. The score is the promoter share minus the
							detractor share, so it runs from -100 to 100, and everyone who has answered counts once. The last-
							{RECENT_NPS_DAYS}-days figure is the same arithmetic over answers given in that span alone
							{nps === null ? "" : ` (${fmtInt(nps.recent.responses)} here)`}, so it moves as opinion shifts rather than
							only as the round&apos;s history grows; answers with no date count towards the round&apos;s score but not
							towards it. The all-time line pools every round&apos;s answers into one score. Read from the NPS Responses
							table the dashboard&apos;s prompt writes to, cached for a minute. Earlier rounds are kept apart from this
							round; Round 1&apos;s answers were copied from the Signups table.
						</p>
					</Panel>

					{/* The wrapper is the container the figures' stacking reads, since a panel cannot take a class here; see `.hl-overview-reviewer`. */}
					<div className="hl-overview-reviewer">
						<Panel
							actions={
								<span className="hl-hint hl-note--inline">each project counted once, in the state its card shows</span>
							}
							title="Reviewer activity"
						>
							<div className="flex flex-wrap items-center justify-between gap-6">
								<ShareDonut
									centerLabel="submitted"
									colors={["var(--color-teal)", "var(--color-coin)", "var(--color-flame)", "var(--color-accent)"]}
									empty="No projects with a review state yet."
									measure="Project review status"
									rows={projectReviewStatuses.map(s => ({ label: s.label, value: s.value }))}
								/>
								{/* A column beside the donut, and a row once the donut pushes it onto its own line: the figures' own width decides, see `.hl-figure-stack`. */}
								<div className="hl-figure-stack">
									<div className="hl-figure-stack-list">
										<Stat label="Reviewed today" value={reviewer.reviewedToday} />
										<Stat label="Projects reviewed" value={reviewer.reviewedTotal} />
									</div>
								</div>
							</div>
							<Table head={["Outcome", "Today", "All time"]}>
								{reviewer.byResult.map(row => (
									<tr key={row.result}>
										<td>{RESULT_LABEL[row.result]}</td>
										<td className="hl-mono">{fmtInt(row.today)}</td>
										<td className="hl-mono">{fmtInt(row.total)}</td>
									</tr>
								))}
							</Table>
							<p className="hl-hint hl-note">
								Each project is counted once, in the one state it is in now: rejected if either phase was rejected,
								needs changes if either phase is waiting on the maker, pending if either phase is in review, otherwise
								approved. It is the same state the project&apos;s card shows, so a design approved while its build is
								still in review reads as pending rather than as two slices, and a resubmission does not leave a second
								copy of the project behind. Projects that have never been submitted are left out. Console decisions are
								included.
							</p>
						</Panel>
					</div>
				</div>
			</div>
		</>
	)
}
