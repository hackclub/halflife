import { ActivityStrip, DauChart, ProgrammeFilterProvider } from "@/app/components/admin/ActivityCharts"
import { GoalHoursChart } from "@/app/components/admin/GoalHoursChart"
import { HoursByWeekChart, ProjectsByWeekChart } from "@/app/components/admin/WeekClusterCharts"
import { Panel } from "@/app/components/ui"
import { getProgramSettings } from "@/lib/program"
import { getDailyActiveUsers, getDailyActivity, getDailyActivityByGoal } from "@/lib/queries/admin-analytics"
import { getHoursByWeek, getProjectsByWeek } from "@/lib/queries/admin-journey"

/** Activity: daily and weekly activity charts. Only its own queries run when this tab is open. */
export async function ActivityTab() {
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
