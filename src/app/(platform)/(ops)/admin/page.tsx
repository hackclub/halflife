import type { Metadata, Route } from "next"
import Link from "next/link"
import { ActivityStrip, DauChart, ProgrammeFilterProvider } from "@/app/components/admin/ActivityCharts"
import { ActivityShareChart } from "@/app/components/admin/ActivityShareChart"
import { GoalHoursChart } from "@/app/components/admin/GoalHoursChart"
import { HoursHistogram } from "@/app/components/admin/HoursHistogram"
import { fmtHours } from "@/app/components/admin/overview-format"
import { MetricPie, ShareDonut } from "@/app/components/admin/ShareCharts"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { UserFlowDiagram } from "@/app/components/admin/UserFlowDiagram"
import { HoursByWeekChart, ProjectsByWeekChart } from "@/app/components/admin/WeekClusterCharts"
import { EmptyState, PageHeader, Panel, Stat, Table } from "@/app/components/ui"
import { getProgrammeNps } from "@/lib/airtable/nps"
import { formatUtcDateTime } from "@/lib/deadline"
import type { ReviewResult } from "@/lib/enums"
import { fmtInt } from "@/lib/numbers"
import { requireAnyPermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { getProgramSettings } from "@/lib/program"
import {
	getAdminCounters,
	getAreaStats,
	getCountryStats,
	getDailyActiveUsers,
	getDailyActivity,
	getDailyActivityByGoal,
	getHoursDistribution,
} from "@/lib/queries/admin-analytics"
import { getUserFlowSankey } from "@/lib/queries/admin-flow"
import {
	getFirstProjectStats,
	getHoursByWeek,
	getProjectsByWeek,
	getUserFlowFunnel,
	getUserFlowWeekly,
} from "@/lib/queries/admin-journey"
import { countContentReports } from "@/lib/queries/admin-moderation"
import { getProjectReviewStatuses, getReviewerStats, getVerificationStats } from "@/lib/queries/admin-reviews"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { getLatestSyncRuns } from "@/lib/sync-run-log"

export const metadata: Metadata = {
	title: "Overview",
}

export const dynamic = "force-dynamic"

/** An NPS keeps its sign, so a positive score reads as positive rather than as an unsigned count. */
const fmtNps = (score: number | null) => (score === null ? "-" : score > 0 ? `+${score}` : String(score))

/** Outcome wording, the same one a maker is told in lib/notifications. */
const RESULT_LABEL: { [_ in ReviewResult]: string } = {
	APPROVED: "Approved",
	REJECTED: "Rejected",
	RETURNED: "Changes requested",
}

/** The tabs in the order the chips and the [ and ] keys step through them. */
const TABS = [
	{ id: "summary", label: "Summary" },
	{ id: "people", label: "People" },
	{ id: "activity", label: "Activity" },
	{ id: "jobs", label: "Jobs" },
] as const

type OverviewTab = (typeof TABS)[number]["id"]

const tabHref = (id: OverviewTab): Route => (id === "summary" ? "/admin" : `/admin?tab=${id}`)

interface Props {
	searchParams: Promise<{ tab?: SearchParamValue }>
}

export default async function AdminOverviewPage({ searchParams }: Props) {
	await requireAnyPermissionPage(
		Permission.VIEW_USERS,
		Permission.MANAGE_SHOP,
		Permission.FULFILL_ORDERS,
		Permission.VIEW_AUDIT_LOG,
		Permission.MANAGE_PROGRAM,
	)
	// The tab, taken as the single value the URL named: a repeated parameter arrives as an array, which is not a tab.
	const { tab: requestedTab } = firstValues(await searchParams)
	const tab: OverviewTab = TABS.find(item => item.id === requestedTab)?.id ?? "summary"

	return (
		<div className="hl-stack">
			<PageHeader
				actions={
					<div className="hl-row">
						{TABS.map((item, index) => (
							<Link
								aria-current={item.id === tab || undefined}
								aria-keyshortcuts={`Alt+${index + 1}`}
								className="hl-chip"
								href={tabHref(item.id)}
								key={item.id}
							>
								{item.label}
								<kbd className="hl-hotkey hl-tab-key">{index + 1}</kbd>
							</Link>
						))}
					</div>
				}
				compact
				title="Overview"
			/>
			<TabKeys current={tabHref(tab)} hrefs={TABS.map(item => tabHref(item.id))} />

			{tab === "summary" ? <SummaryTab /> : null}
			{tab === "people" ? <PeopleTab /> : null}
			{tab === "activity" ? <ActivityTab /> : null}
			{tab === "jobs" ? <JobsTab /> : null}
		</div>
	)
}

/** Summary: what needs attention, the headline figures, NPS and reviewer activity. Only its own queries run when this tab is open. */
async function SummaryTab() {
	const [counters, nps, activeUsers, projectReviewStatuses, reviewer, reportCounts] = await Promise.all([
		getAdminCounters(),
		getProgrammeNps(),
		getDailyActiveUsers(),
		getProjectReviewStatuses(),
		getReviewerStats(),
		countContentReports(),
	])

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
						title="Net Promoter Score"
					>
						{nps === null ? (
							<EmptyState>NPS is unavailable: Airtable is not configured or did not answer.</EmptyState>
						) : nps.responses === 0 ? (
							<EmptyState>Nobody has answered the NPS question yet.</EmptyState>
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
								<Stat label="Net Promoter Score" value={fmtNps(nps.score)} />
							</div>
						)}
						<p className="hl-hint hl-note">
							Promoters score 9 or 10, passives 7 or 8 and detractors 0 to 6. The score is the promoter share minus the
							detractor share, so it runs from -100 to 100, and everyone who has answered counts once. Read from the
							same Signups table the dashboard&apos;s prompt writes to, cached for a minute.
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

/** People: the sign-up flow, where people come from and what they chose. Only its own queries run when this tab is open. */
async function PeopleTab() {
	const [flow, sankeyData, weeklyFlow, areas, countries, hoursSpread, firstProjects, verification] = await Promise.all([
		getUserFlowFunnel(),
		getUserFlowSankey(),
		getUserFlowWeekly(),
		getAreaStats(),
		getCountryStats(),
		getHoursDistribution(),
		getFirstProjectStats(),
		getVerificationStats(),
	])

	return (
		<>
			<UserFlowDiagram sankey={sankeyData.diagram} steps={flow} weeks={weeklyFlow} />

			<Panel title="Activities after onboarding">
				<ActivityShareChart share={sankeyData.activityShare} />
			</Panel>

			<Panel title="Users & hours by continent">
				<div className="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] items-start gap-6">
					<MetricPie format={fmtInt} pick={r => r.users} rows={areas} title="Users" />
					<MetricPie format={fmtHours} pick={r => r.hours} rows={areas} title="Hours" />
				</div>
				<p className="hl-hint hl-note">
					Continents group each account&apos;s timezone; Unknown has none on file. Hours count journal devlogs
					(reviewer-adjusted where set) plus linked Hackatime time, attributed to the author&apos;s region.
				</p>
			</Panel>

			<Panel title="Users & hours by country">
				<div className="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] items-start gap-6">
					<MetricPie
						format={fmtInt}
						pick={r => r.users}
						rows={countries.map(c => ({ hours: c.hours, label: c.country, users: c.users }))}
						title="Users"
					/>
					<MetricPie
						format={fmtHours}
						pick={r => r.hours}
						rows={countries.map(c => ({ hours: c.hours, label: c.country, users: c.users }))}
						title="Hours"
					/>
				</div>
				<p className="hl-hint hl-note">
					Countries map each account&apos;s timezone; zones with nothing to place read as Unknown.
				</p>
			</Panel>

			<Panel title="First project choice">
				<ShareDonut
					empty="No finished setups yet."
					measure="First project choice"
					rows={firstProjects.map(s => ({ label: s.label, value: s.users }))}
				/>
				<p className="hl-hint hl-note">
					Users who finished setup and still have their week-one project. Starter names come from the catalogue; Custom
					project means they named their own idea.
				</p>
			</Panel>

			<Panel title="Identity verification">
				<ShareDonut
					empty="No accounts yet."
					measure="Identity status"
					rows={verification.map(s => ({ label: s.label, value: s.users }))}
				/>
				<p className="hl-hint hl-note">
					Hack Club Auth&apos;s own reading of each account, taken at its last sign-in or purchase. Only a verified
					identity can be paid; needs verification is somebody part-way through IDV, and not asked is an account no
					sign-in has reported on yet.
				</p>
			</Panel>

			<Panel title="Hours per participant">
				<HoursHistogram data={hoursSpread} />
			</Panel>
		</>
	)
}

/** Activity: daily and weekly activity charts. Only its own queries run when this tab is open. */
async function ActivityTab() {
	const [settings, activity, activeUsers, activityByGoal, projectsByWeek, hoursByWeek] = await Promise.all([
		getProgramSettings(),
		getDailyActivity(),
		getDailyActiveUsers(),
		getDailyActivityByGoal(),
		getProjectsByWeek(),
		getHoursByWeek(),
	])

	// `eventStartDate` is stored as UTC midnight of the calendar day the programme opens, which is also the day week 1 opens in the programme's timezone. The charts' days are effective dates in that timezone, so its UTC date is what they are compared against.
	const programmeStart = settings.eventStartDate.toISOString().slice(0, 10)

	return (
		<>
			<ProgrammeFilterProvider programmeStart={programmeStart}>
				<Panel title="Daily active users">
					<DauChart days={activeUsers.days} />
					<p className="hl-hint hl-note">
						A person counts once a day, and only once that day&apos;s tracked time reaches 15 minutes. A visit with no
						time logged does not count, and neither do three devlogs where one would have done. Days are
						program-timezone effective dates, the day the work counted for. The bars behind the line are each
						week&apos;s average, over the days that week covers on the chart, and are labelled where they are wide
						enough to hold the number.
					</p>
				</Panel>

				<Panel title="Activity over time">
					<ActivityStrip days={activity} />
					<p className="hl-hint hl-note">
						Days are program-timezone effective dates, the day the work counted for. Hours count journal devlogs only.
					</p>
				</Panel>

				<Panel title="Activity per user over time">
					<ActivityStrip days={activity} perUser />
					<p className="hl-hint hl-note">
						One person&apos;s average working day rather than the programme&apos;s total. Read beside the chart above,
						the totals say how much was done and this says how thinly it was spread, so a busy day and a flat average
						together mean the work was going somewhere, and both rising means more people joined in.
					</p>
				</Panel>
			</ProgrammeFilterProvider>

			<Panel title="Hours per user by goal">
				<GoalHoursChart days={activityByGoal} />
				<p className="hl-hint hl-note">
					The same hours split by what each maker said they are here for. Where the three lines separate, the goal
					question is saying something about effort; where they move together, it is saying something about the
					programme.
				</p>
			</Panel>

			<Panel title="Projects per week">
				<ProjectsByWeekChart weeks={projectsByWeek} />
				<p className="hl-hint hl-note">
					What people are building, by the week it is for. A project sits in its theme&apos;s design week once the
					design has been handed in, and in the build week once the build has, so the two PCBs blocks are different
					projects, not one cohort counted twice.
				</p>
			</Panel>
			<Panel title="Hours per week">
				<HoursByWeekChart weeks={hoursByWeek} />
			</Panel>
		</>
	)
}

/** Jobs: when each scheduled job last succeeded and what it recorded. */
async function JobsTab() {
	const syncs = await getLatestSyncRuns([
		"hackatime",
		"airtable_ysws",
		"airtable_rsvp",
		"airtable_loops",
		"claim_sweep",
		"printer_reconcile",
		"help_ticket_summary",
		"project_review_summary",
	])

	return (
		<Panel actions={<Link href="/admin/audit?action=AIRTABLE_SYNC_FAILURE">Sync failures</Link>} title="Scheduled jobs">
			{syncs.length === 0 ? (
				<EmptyState>No job has completed yet. Run them by hand from Orchard to check the wiring.</EmptyState>
			) : (
				<Table head={["Job", "Last success", "Result"]}>
					{syncs.map(run => (
						<tr key={run.syncKey}>
							<td className="hl-mono">{run.syncKey}</td>
							<td className="hl-mono">{formatUtcDateTime(run.lastRunAt)}</td>
							<td>
								<SyncResult result={run.result} />
							</td>
						</tr>
					))}
				</Table>
			)}
		</Panel>
	)
}

/** A value as a job records it: plain, so a flag reads `false` rather than `"false"` behind JSON quotes. */
function scalarText(value: unknown): string {
	if (value === null || value === undefined) return "—"
	if (typeof value === "string") return value
	if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value)
	return JSON.stringify(value) ?? "—"
}

/**
 * A job's result as the counters it actually holds.
 *
 * Every scheduled job records a flat object – `scanned`, `updated`, `failed`, `degraded` – and the one-line JSON dump made a reader pick the numbers out of brackets, quotes and commas. Here the keys are small mono labels and the values sit beside them, wrapping down the cell instead of forcing the panel sideways. A job that ever records something nested falls back to indented JSON, so nothing is hidden behind a summary.
 */
function SyncResult({ result }: Readonly<{ result: unknown }>) {
	if (result === null || result === undefined) return <span className="hl-muted">—</span>
	if (typeof result !== "object") return <span className="hl-mono">{scalarText(result)}</span>

	const entries = Object.entries(result)
	if (entries.length === 0) return <span className="hl-muted">—</span>

	// An array or a nested object is a payload, not a set of counters, so it keeps the shape JSON gives it.
	if (Array.isArray(result) || entries.some(([, value]) => value !== null && typeof value === "object"))
		return <pre className="hl-audit-json">{JSON.stringify(result, null, 2)}</pre>

	return (
		<ul className="hl-sync-result">
			{entries.map(([key, value]) => (
				<li key={key}>
					<span className="hl-sync-key">{key}</span>
					<span className="hl-sync-value">{scalarText(value)}</span>
				</li>
			))}
		</ul>
	)
}
