import { ActivityShareChart } from "@/app/components/admin/ActivityShareChart"
import { HoursHistogram } from "@/app/components/admin/HoursHistogram"
import { fmtHours } from "@/app/components/admin/overview-format"
import { MetricPie, ShareDonut } from "@/app/components/admin/ShareCharts"
import { UserFlowDiagram } from "@/app/components/admin/UserFlowDiagram"
import { Panel } from "@/app/components/ui"
import { fmtInt } from "@/lib/numbers"
import { getAreaStats, getCountryStats, getHoursDistribution } from "@/lib/queries/admin-analytics"
import { getUserFlowSankey } from "@/lib/queries/admin-flow"
import { getFirstProjectStats, getUserFlowFunnel, getUserFlowWeekly } from "@/lib/queries/admin-journey"
import { getVerificationStats } from "@/lib/queries/admin-reviews"

/** People: the sign-up flow, where people come from and what they chose. Only its own queries run when this tab is open. */
export async function PeopleTab() {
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
