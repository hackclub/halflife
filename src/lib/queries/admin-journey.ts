import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { getStarterProject, stepIndexOf } from "@/lib/config/onboarding"
import {
	DESIGN_WEEKS,
	scheduledWeekFor,
	scheduleForWeek,
	TOTAL_WEEKS,
	themeLabel,
	WARMUP_THEME,
	WARMUP_WEEK_ID,
} from "@/lib/config/program"
import { projectTierId } from "@/lib/config/tiers"
import { HoursSource, Phase, PhaseStatus, Theme } from "@/lib/enums"
import { emptyRecordings, recordingsByOwner, rollUpHours } from "@/lib/hours"
import { pctOf, round1 } from "@/lib/numbers"
import db from "@/lib/prisma8"
import { getProgramSettings, weekNumberForDate } from "@/lib/program"

export interface FlowStep {
	count: number
	/** Share of the previous step that stopped here. */
	dropOffPct: number
	hint: string
	id: string
	label: string
	/** Share of everyone who signed up that got this far. */
	ofSignupsPct: number
	/** Share of the previous step that made it down to this one. */
	retainPct: number
}

/**
 * The participant journey as a funnel. Each row counts people who ALSO did every step above it, so a step never has more people than the one before it and drop-off is never negative – whatever order things actually happened in.
 *
 * Steps with a named marker come from User (lib/analytics); "named a project" and the repo/devlog steps are derived from their own tables; "repo checks passed" is stamped by the submit path, where the checks that gate a submission came back green. The onboarding and goal steps in between are derived as noted below.
 *
 * The three reel steps that used to sit here ("started a reel upload", "uploaded a reel", "posted a reel") are gone. A funnel can only draw one spine, so putting reel posting on it said every maker who did not post a reel had dropped out, when a maker who is quietly journalling and building has not. Reel posting is one branch of the journey rather than a rung on it, and a branch is what the Sankey view draws: it can show a maker who added a devlog and posted a reel in either order, which a top-to-bottom funnel cannot represent at all.
 *
 * `posted` survives as a history guard on the onboarding and goal steps even now its own row is gone: the goal prompt shipped after the first reels, so "finished onboarding" and "set a goal" each mean "did this OR already did something later that presupposes it". Without the fallback, backfilling either column would silently shrink every step beneath it instead of showing a real drop.
 *
 * The tracked-time rows that used to end this funnel ("Hackatimed", "Lapsed", "Devlogged") are gone, and two queries with them. Counted on a cumulative spine they asked a question the spine cannot answer: "of the people who got this far, how many have a Hackatime link" reads a maker who journals competently and never links Hackatime as a drop-off, when they did not drop out of anything – they took a different route through the same week. Activity is a set of branches rather than rungs, and branches are what the Sankey view draws: there they sit in one activity stage as ribbons of whatever width they really are, in any order, which is the only shape that can show a maker who both journalled and linked Hackatime. One fact, drawn once, rather than drawn twice in two shapes that disagree.
 */
export async function getUserFlowFunnel(): Promise<FlowStep[]> {
	const [users, sessionUsers, projectUsers, devlogUsers, repoUsers] = await Promise.all([
		db.orm.public.User.select(
			"firstChecksPassedAt",
			"firstProjectAt",
			"firstReelAt",
			"firstSubmissionAt",
			"hardwareExperience",
			"id",
			"onboardingCompletedAt",
			"onboardingStep",
			"participantGoal",
		).all(),
		// People who logged in: a sign-in is what issues a session. Derived from the table rather than the lastLoginAt marker, so the funnel does not depend on the analytics backfill having run.
		db.orm.public.Session.distinct("userId").select("userId").all(),
		// The onboarding paper trail, per person, read off their live projects: a description means they named something, a starter means they took one of the catalogue's, and a requested tier means they answered the tier question. One read for all three because the funnel needs them together.
		db.orm.public.ThemeProject.where({ deletedAt: null })
			.select("description", "requestedTier", "starterProjectId", "userId")
			.all(),
		// People who added a devlog: a project with a real work session on it.
		db.orm.public.User.where(user =>
			user.themeProjects.some(project =>
				and(
					project.deletedAt.isNull(),
					project.workSessions.some(session =>
						and(
							session.deletedAt.isNull(),
							or(
								session.hoursSource.neq(HoursSource.HACKATIME_TRACKED),
								// Same rule as the Loops lastEntryAt sync: a real entry is a session the maker wrote, or one carrying a timelapse. A HACKATIME_TRACKED row with no timelapse is only a link, not a devlog.
								session.timelapses.some(),
							),
						),
					),
				),
			),
		)
			.select("id")
			.all(),
		// People who connected a repository to a project.
		db.orm.public.ThemeProject.where({ deletedAt: null })
			.where(project =>
				or(project.githubRepo.isNotNull(), project.repoSyncRepo.isNotNull(), project.repoSyncEnabled.eq(true)),
			)
			.distinct("userId")
			.select("userId")
			.all(),
	])

	const sessions = new Set(sessionUsers.map(s => s.userId))
	const named = new Set(projectUsers.filter(p => p.description !== null && p.description !== "").map(p => p.userId))
	const tookStarter = new Set(projectUsers.filter(p => p.starterProjectId !== null).map(p => p.userId))
	const pickedTier = new Set(projectUsers.filter(p => p.requestedTier !== null).map(p => p.userId))
	const devlogs = new Set(devlogUsers.map(u => u.id))
	const repos = new Set(repoUsers.map(u => u.userId))

	// One boolean per step per person, in funnel order; steps[0] (signup) is true for everyone. The `|| posted` / `|| submitted` fallbacks are the history guard described above the function – do not drop them.
	//
	// The onboarding steps between "started" and "finished" are read from `onboardingStep` (the furthest step reached, 0-based) rather than from a marker per step, because that one column is the state machine's own answer and predates nothing. Each carries `|| completed` so a person who finished is never missing from an earlier row, and each also accepts the branch that skips it: a starter pick jumps the project and idea steps, so "named or picked" and "tier settled" are ORs, not a single column.
	const ONBOARDING = {
		idea: stepIndexOf("idea"),
		repo: stepIndexOf("repo"),
		tracking: stepIndexOf("tracking"),
		week: stepIndexOf("week"),
	} as const
	const flags = users.map(u => {
		const posted = u.firstReelAt !== null
		const submitted = u.firstSubmissionAt !== null
		const completed = u.onboardingCompletedAt !== null
		const step = u.onboardingStep
		const reached = (n: number) => step >= n || completed
		return [
			true,
			sessions.has(u.id),
			u.hardwareExperience !== null || completed || u.firstProjectAt !== null,
			reached(ONBOARDING.week),
			named.has(u.id) || tookStarter.has(u.id) || completed,
			reached(ONBOARDING.idea) || tookStarter.has(u.id),
			pickedTier.has(u.id) || tookStarter.has(u.id) || completed,
			reached(ONBOARDING.tracking),
			reached(ONBOARDING.repo),
			completed || posted || submitted,
			u.firstProjectAt !== null,
			u.participantGoal !== null || posted || submitted,
			devlogs.has(u.id),
			repos.has(u.id),
			u.firstChecksPassedAt !== null,
			submitted,
		]
	})
	const total = users.length

	const defs = [
		{ hint: "Account in the database", id: "signedUp", label: "Signed up" },
		{ hint: "At least one sign-in", id: "loggedIn", label: "Logged in" },
		{ hint: "Answered the first getting-started question", id: "startedOnboarding", label: "Started onboarding" },
		{ hint: "Saw what this week's theme is", id: "reachedWeek", label: "Reached the week step" },
		{
			hint: "Described a project, or took a starter",
			id: "namedProject",
			label: "Named or picked a project",
		},
		{ hint: "Passed the project step to the starter ideas", id: "reachedIdea", label: "Reached the idea step" },
		{ hint: "Answered the tier question, or took a starter", id: "pickedTier", label: "Picked a tier" },
		{ hint: "Saw how hours are logged", id: "reachedTracking", label: "Reached time tracking" },
		{ hint: "Saw the optional repo-linking question", id: "reachedRepo", label: "Reached the repo step" },
		{ hint: "Worked through every getting-started step", id: "finishedOnboarding", label: "Finished onboarding" },
		{ hint: "A project row with its first marker stamped", id: "createdProject", label: "Created a project" },
		{ hint: "Answered what they are here for", id: "setGoal", label: "Set a goal" },
		{ hint: "Logged a work session on a project", id: "addedDevlog", label: "Added a devlog" },
		{ hint: "Linked an external repository to a project", id: "connectedRepo", label: "Connected a repo" },
		{
			hint: "Every submission met the repo checks (a Displays project may waive firmware by confirming no microcontroller)",
			id: "checksPassed",
			label: "Repo checks passed",
		},
		{ hint: "Handed a phase in for review", id: "submitted", label: "Submitted a project" },
	] as const

	const steps: FlowStep[] = []
	for (const [n, def] of defs.entries()) {
		let count = 0
		for (const f of flags) {
			let ok = true
			for (let k = 0; k <= n; k += 1)
				if (!f[k]) {
					ok = false
					break
				}

			if (ok) count += 1
		}
		const prev = n === 0 ? total : (steps[n - 1]?.count ?? total)
		steps.push({
			...def,
			count,
			dropOffPct: n === 0 ? 0 : pctOf(prev - count, prev),
			ofSignupsPct: pctOf(count, total),
			retainPct: pctOf(count, prev),
		})
	}
	return steps
}

export interface WeekFlowStep {
	/** Distinct people who handed in a project for this week. */
	count: number
	/** What the week's project is, e.g. "PCBs · design week". */
	hint: string
	label: string
	/** Share of everyone signed up who handed in this week's project. */
	ofSignupsPct: number
	week: number
}

/**
 * The season week by week: how many people handed in each week's project, for the weeks that have opened.
 *
 * "This week's project" is the theme and phase the schedule puts in that week, not the week a hand-in happened to land in – a maker who hands week 2's design in during week 4 still belongs to week 2, which is the week the work was for. Any hand-in counts, in review, approved or sent back, because all three say the maker put the work in; a week taken back has had its open row deleted, so it stops counting. Rows from before `scheduledWeek` was recorded fall back to the theme and phase's own week, the same rule the Loops sync resolves a submission by.
 *
 * Only weeks that have opened are returned. A week still in the future has no submitters because nobody could hand in yet, which is not the same finding as a week nobody handed in for, and drawing it as a zero would read as the latter.
 *
 * The count is people, not hand-ins: a maker who handed in both the design and the build for a week is one person on that week's row.
 */
export async function getUserFlowWeekly(): Promise<WeekFlowStep[]> {
	const settings = await getProgramSettings()
	const currentWeek = weekNumberForDate(settings.eventStartDate, new Date(), settings.programTimezone)
	// The build block opens together at the first build week (see weekOpensAt), so a week 9 build can be handed in
	// during week 6. Counting only up to the current week would hide those hand-ins until their own week arrived.
	const openWeeks = currentWeek > DESIGN_WEEKS ? TOTAL_WEEKS : Math.max(0, Math.min(TOTAL_WEEKS, currentWeek))
	if (openWeeks < 1) return []

	const [signups, submissions] = await Promise.all([
		db.orm.public.User.aggregate(a => ({ count: a.count() })),
		db.orm.public.PhaseSubmission.where(submission =>
			or(
				and(submission.scheduledWeek.gte(1), submission.scheduledWeek.lte(openWeeks)),
				submission.scheduledWeek.isNull(),
			),
		)
			// Null rows are kept because a hand-in from before `scheduledWeek` was recorded only finds its week through its theme and phase below.
			.where(submission => submission.themeProject.some(project => project.deletedAt.isNull()))
			.select("id", "phase", "scheduledWeek")
			.include("themeProject", project => project.select("theme", "userId"))
			.all(),
	])

	const submitters = new Map<number, Set<string>>()
	for (const submission of submissions) {
		if (!submission.themeProject) throw new Error(`submission ${submission.id} has no project`)
		const week = submission.scheduledWeek ?? scheduledWeekFor(submission.themeProject.theme, submission.phase)
		if (week < 1 || week > openWeeks) continue
		const seen = submitters.get(week) ?? new Set<string>()
		seen.add(submission.themeProject.userId)
		submitters.set(week, seen)
	}

	return Array.from({ length: openWeeks }, (_, i) => {
		const week = i + 1
		const scheduled = scheduleForWeek(week)
		const count = submitters.get(week)?.size ?? 0
		return {
			count,
			hint: scheduled
				? `${themeLabel(scheduled.theme.id)} · ${scheduled.phase === Phase.DESIGN ? "design" : "build"} week`
				: "No theme scheduled",
			label: `Week ${week}`,
			ofSignupsPct: pctOf(count, signups.count),
			week,
		}
	})
}

export interface FirstProjectStat {
	/** Starter title, or "Custom project" for a self-named idea. */
	label: string
	starter: boolean
	users: number
}

const pretty = (id: string) =>
	getStarterProject(id)?.title
	?? id
		.split(/[-_]/)
		.map(w => (w ? w[0]?.toUpperCase() + w.slice(1) : w))
		.join(" ")

/**
 * What users chose for their first project: which starter, or a custom idea.
 *
 * Setup edits one row – the week-one (PCB) project – so its final `starterProjectId` is the choice: a starter id, or null for custom. Only users who finished setup and still have that project count; accounts with no week-one row made no choice in this system.
 */
export async function getFirstProjectStats(): Promise<FirstProjectStat[]> {
	const rows = await db.orm.public.ThemeProject.where({ deletedAt: null, theme: Theme.PCB })
		.where(project => project.user.some(user => user.onboardingCompletedAt.isNotNull()))
		.select("starterProjectId")
		.all()

	const counts = new Map<string | null, number>()
	for (const r of rows) counts.set(r.starterProjectId, (counts.get(r.starterProjectId) ?? 0) + 1)

	// Starter ids outlive the catalogue: resolve a title when one exists, else show the id prettified rather than dropped.

	return [...counts]
		.filter(([, users]) => users > 0)
		.map(([starterId, users]) => ({
			label: starterId === null ? "Custom project" : pretty(starterId),
			starter: starterId !== null,
			users,
		}))
		.toSorted((a, b) => b.users - a.users)
}

/** The four columns each week's cluster is split into. */
export interface WeekProjectCluster {
	/** What the axis prints: the theme, or the warm-up track. */
	label: string
	/** Which half of the season this week is, or null for the warm-up import, which is not scheduled at all. */
	phase: Phase | null
	/** Projects that took one of the suggested starter ideas. Locked to Tier 1, so never also a custom column. */
	starter: number
	tier1: number
	tier2: number
	tier3: number
	/** 0 for the warm-up import, then the ten program weeks in order. */
	week: number
}

/**
 * Which column a project belongs in.
 *
 * A starter is its own column rather than a tier: picking one locks the request to Tier 1, so counting it as a custom tier-1 would make the two indistinguishable, and which of them a week is funding is exactly the question.
 *
 * The tier is `projectTierId`'s: the reviewer's decision once the design is approved, the maker's ask before that. Null resolves to a tier-1 request.
 */
function projectColumn(project: {
	designStatus: PhaseStatus
	starterProjectId: string | null
	tier: number | null
	requestedTier: number | null
}): "starter" | "tier1" | "tier2" | "tier3" {
	if (project.starterProjectId) return "starter"
	const tier = projectTierId(project)
	if (tier === 2) return "tier2"
	if (tier === 3) return "tier3"
	return "tier1"
}

/** One column of the season, before any measure is put in it. */
interface WeekSlot {
	label: string
	phase: Phase | null
	week: number
}

/**
 * Every week of the season in order: the warm-up import, then the ten scheduled weeks.
 *
 * Shared by the two per-week charts so their axes cannot drift – both draw one column per entry here, which is what makes them readable side by side. A week the schedule has nothing for is still a column, labelled by number, so the axis draws the whole season rather than the part of it that has been reached.
 */
function weekSlots(): WeekSlot[] {
	const slots: WeekSlot[] = [{ label: WARMUP_THEME.label, phase: null, week: WARMUP_WEEK_ID }]
	for (let week = 1; week <= TOTAL_WEEKS; week++) {
		const scheduled = scheduleForWeek(week)
		slots.push({
			label: scheduled ? themeLabel(scheduled.theme.id) : `Week ${week}`,
			phase: scheduled?.phase ?? null,
			week,
		})
	}
	return slots
}

/**
 * How many projects are in each stage, by the week that stage runs in.
 *
 * A project is in a week's column when that week's phase is actually under way – `designStatus` or `buildStatus` has left `draft`, which happens the first time the phase is submitted. A project that has been designed and built therefore appears in both of its theme's weeks, which is correct: those are two pieces of work, five weeks apart, and each is its own thing a week is funding.
 *
 * What this deliberately no longer does is count every project in both weeks regardless. That made a theme's two columns identical – 2,178 PCB projects in week 1 and the same 2,178 in week 6 – when only a fraction had reached the build. A named project nothing has happened to yet is in neither column, because no week is funding it yet.
 *
 * The warm-up track needs no special case: it is one phase on one of the two statuses, and `scheduledWeekFor` sends both to the single warm-up column.
 */
export async function getProjectsByWeek(): Promise<WeekProjectCluster[]> {
	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null })
		.select("buildStatus", "designStatus", "requestedTier", "starterProjectId", "theme", "tier")
		.all()

	const clusters = new Map<number, WeekProjectCluster>()
	for (const slot of weekSlots()) clusters.set(slot.week, { ...slot, starter: 0, tier1: 0, tier2: 0, tier3: 0 })

	for (const project of projects) {
		const column = projectColumn(project)
		for (const phase of [Phase.DESIGN, Phase.BUILD]) {
			// The same threshold `getHoursByWeek` reads: a phase starts being one of these stages when it stops being a draft, so the two charts change together rather than one counting a project the other has no hours for.
			const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
			if (status === PhaseStatus.draft) continue
			const cluster = clusters.get(scheduledWeekFor(project.theme, phase))
			// A theme scheduled outside the season draws nowhere rather than inventing a column for itself.
			if (!cluster) continue
			cluster[column] += 1
		}
	}

	return [...clusters.values()].toSorted((a, b) => a.week - b.week)
}

export interface WeekHoursCluster {
	/** What the axis prints: the theme, or the warm-up track. */
	label: string
	/** Which half of the season this week is, or null for the warm-up import, which is not scheduled at all. */
	phase: Phase | null
	/** Hours logged by starter projects in this week, and so on down the four columns. */
	starter: number
	tier1: number
	tier2: number
	tier3: number
	/** 0 for the warm-up import, then the ten program weeks in order. */
	week: number
}

/**
 * Hours logged for each week, split by what kind of project each hour belongs to.
 *
 * The companion to `getProjectsByWeek`: the same eleven columns and the same four kinds, measured in the hours each stage's projects have put in rather than how many of them there are. Read together, one says how much work a week's stage represents and this says how many projects are carrying it.
 *
 * Each hour is counted once. A project's phases are attributed to their own weeks rather than the whole project being counted in both – an hours chart that added a project's build hours to its design week as well would not be measuring anything that happened. The warm-up track is one column because a warm-up is one submission with one phase, so there is no second week to separate out.
 *
 * The hours are the ledger's, through `rollUpHours` on each (project, phase) – the same call the project page and the reviewer's numbers use, so a sitting that was both journalled and tracked is not counted twice here either. A project named but never logged against contributes nothing, which is why a week can be busy on the projects chart and flat on this one.
 */
export async function getHoursByWeek(): Promise<WeekHoursCluster[]> {
	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null })
		.where(project => project.namedAt.isNotNull())
		.select("designStatus", "requestedTier", "starterProjectId", "theme", "tier", "userId")
		.include("hackatimeLinks", links =>
			links.select(
				"cachedOverlap",
				"cachedPairOverlap",
				"cachedSeconds",
				"claimedSecondsAtReview",
				"hackatimeProject",
				"hoursApproved",
				"phase",
			),
		)
		.include("workSessions", sessions =>
			sessions.select("hoursApproved", "hoursClaimed", "hoursSource", "phase").where({ deletedAt: null }),
		)
		.all()

	const clusters = new Map<number, WeekHoursCluster>()
	for (const slot of weekSlots()) clusters.set(slot.week, { ...slot, starter: 0, tier1: 0, tier2: 0, tier3: 0 })

	// Every maker's recordings under a Hackatime project name, whatever project or phase they were attached to, so a link is measured against the ones that name its project even when they live on another week's project.
	const recordingsByUser = await recordingsByOwner(db, [...new Set(projects.map(p => p.userId))])

	for (const project of projects) {
		const column = projectColumn(project)
		const recordings = recordingsByUser.get(project.userId) ?? emptyRecordings()

		// Grouped by phase for the journal/link arithmetic, but the recordings a link is deduplicated against cross phases and projects by project name (see `windowsForLink`).
		for (const phase of [Phase.DESIGN, Phase.BUILD]) {
			const sessions = project.workSessions.filter(s => s.phase === phase)
			const links = project.hackatimeLinks.filter(l => l.phase === phase)
			if (sessions.length === 0 && links.length === 0) continue

			const { computedTotal } = rollUpHours(sessions, links, null, recordings)
			const cluster = clusters.get(scheduledWeekFor(project.theme, phase))
			// A theme scheduled outside the season draws nowhere rather than inventing a column for itself.
			if (!cluster) continue
			cluster[column] += computedTotal
		}
	}

	// Rounded once per column rather than per project, so a week's total is not a sum of eleven hundred individually-rounded hours.
	for (const cluster of clusters.values()) {
		cluster.starter = round1(cluster.starter)
		cluster.tier1 = round1(cluster.tier1)
		cluster.tier2 = round1(cluster.tier2)
		cluster.tier3 = round1(cluster.tier3)
	}

	return [...clusters.values()].toSorted((a, b) => a.week - b.week)
}
