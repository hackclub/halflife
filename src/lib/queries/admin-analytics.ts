import "server-only"
import { isActiveDay } from "@/lib/analytics"
import { GOAL_OPTIONS } from "@/lib/config/goal"
import { type ParticipantGoal, type Phase, ShopOrderStatus } from "@/lib/enums"
import {
	emptyRecordings,
	journalHoursOf,
	type LinkRow,
	recordingsByOwner,
	rollUpHours,
	type SessionRow,
} from "@/lib/hours"
import { round1 } from "@/lib/numbers"
import db from "@/lib/prisma8"
import { effectiveDateFor, getProgramSettings } from "@/lib/program"
import { countryOfTimezone, REGIONS, type RegionId, regionOfTimezone } from "@/lib/regions"
import { withFields } from "@/lib/rows"
import { eachDayBetween, parseDbTimestamp } from "@/lib/time"

export async function getAdminCounters(): Promise<{
	pendingReviews: number
	pendingOrders: number
	participants: number
	shipped: number
}> {
	// One open hand-in per project and phase: the same count the review queue shows, so the figure on this page and the queue cannot disagree. Deleted projects are excluded, as the queue excludes them.
	const open = await db.orm.public.PhaseSubmission.where({ resolvedAt: null })
		.where(submission => submission.themeProject.some(project => project.deletedAt.isNull()))
		.select("phase", "themeProjectId")
		.all()
	const pendingReviews = new Set(open.map(submission => `${submission.themeProjectId}:${submission.phase}`)).size

	const [pendingOrders, participants, shipped] = await Promise.all([
		db.orm.public.ShopOrder.where({ status: ShopOrderStatus.PENDING }).aggregate(a => ({ count: a.count() })),
		db.orm.public.User.aggregate(a => ({ count: a.count() })),
		db.orm.public.PrinterAward.where(award => award.revokedAt.isNull()).aggregate(a => ({ count: a.count() })),
	])
	return {
		participants: participants.count,
		pendingOrders: pendingOrders.count,
		pendingReviews,
		shipped: shipped.count,
	}
}

export interface AreaStat {
	/**
	 * Hours logged by those accounts: journal sessions (reviewer-adjusted where set) plus linked Hackatime time, with a sitting that was both journalled and tracked counted once rather than twice. A HACKATIME_TRACKED session contributes nothing on its own, exactly as the ledger reads it.
	 */
	hours: number
	id: RegionId
	label: string
	/** Accounts whose timezone maps here. */
	users: number
}

export interface CountryStat {
	country: string
	/** Hours logged by those accounts, as above. */
	hours: number
	/** Accounts whose timezone maps here. */
	users: number
}

/**
 * Users and hours per region, for the overview's geography section.
 *
 * Regions come from each account's timezone – the only per-user geography with real coverage (see lib/regions). Hours are attributed to the author's region, never to a project's.
 *
 * `cachedOverlap` and every maker's recordings are read even though this file is a report rather than a ledger, because `rollUpHours` is what decides whether a sitting is counted once or twice and it can only answer from those. Reading the cache without them is how this panel came to report the same hours twice: the seconds were fresh and the overlap was never measured, so there was nothing to subtract against.
 */
async function loadRegionInputs() {
	const [users, sessions, links, recordings] = await Promise.all([
		db.orm.public.User.select("id", "timezone").all(),
		db.orm.public.WorkSession.where({ deletedAt: null })
			.where(session => session.themeProject.some(project => project.deletedAt.isNull()))
			.select("hoursApproved", "hoursClaimed", "hoursSource", "id", "phase", "themeProjectId")
			.include("themeProject", project => project.select("userId"))
			.all(),
		db.orm.public.HackatimeLink.where(link => link.themeProject.some(project => project.deletedAt.isNull()))
			.select("cachedOverlap", "cachedSeconds", "hackatimeProject", "hoursApproved", "id", "phase", "themeProjectId")
			.include("themeProject", project => project.select("userId"))
			.all(),
		recordingsByOwner(db, null),
	])
	// Orphaned rows are skipped and logged: one hard-deleted project must not fail every region figure on the page.
	return {
		links: links.flatMap(link => {
			const { themeProject } = link
			if (!themeProject) {
				console.error(`[admin-analytics] hackatime link ${link.id} has no project; skipped`)
				return []
			}
			return [withFields(link, { themeProject })]
		}),
		recordings,
		sessions: sessions.flatMap(session => {
			const { themeProject } = session
			if (!themeProject) {
				console.error(`[admin-analytics] session ${session.id} has no project; skipped`)
				return []
			}
			return [withFields(session, { themeProject })]
		}),
		users,
	}
}

type RegionInputs = Awaited<ReturnType<typeof loadRegionInputs>>

/** One (project, phase) worth of hours, ready to roll up. */
interface HoursByPhase {
	links: LinkRow[]
	sessions: SessionRow[]
	userId: string
}

export interface HoursByUser {
	/** Total hours per account. An account with nothing logged is absent rather than present at zero. */
	hours: Map<string, number>
	/**
	 * Phases where a link's minutes could not be measured against the journal's recordings, so the overlap was not subtracted.
	 *
	 * Non-zero means some of these totals are an over-count, and it says how much is unverified rather than leaving a deduplicated-looking number to be read as one. It is cold when the overlap has never been measured: `hackatime-sync` measures it every 15 minutes, and a phase that has never had one measured is the reason the ledger reports the same unknown.
	 */
	overlapUnknownPhases: number
}

const phaseKey = (themeProjectId: string, phase: Phase) => `${themeProjectId}:${phase}`

/**
 * Hours per account, read the way the ledger reads them.
 *
 * One definition, shared by the geography panels and the hours distribution, so the two can never disagree about what "hours" means – a total that differed between two panels on the same page would be worse than either being wrong on its own.
 *
 * Reviewer-approved hours replace the claimed figure wherever set; a tracked entry's hours arrive through its link, so the journal row itself contributes nothing. And the minutes a link counted that a timelapse recording of the same sitting already claimed are subtracted, because that is the same subtraction `rollUpHours` makes when a reviewer approves the phase – this used to add both sides of that overlap, so a recorded session that was also tracked was reported twice. Going through `rollUpHours` rather than repeating its arithmetic is the point: the rules here decide what people are paid, and a second copy that drifts is a second answer to "how many hours is this".
 *
 * Grouped by project *and* phase for the journal/link arithmetic, but the recordings a link is deduplicated against are not confined to that group: a clip attached in one week can carry tracked time that was linked on another week's project, and the recording's own Hackatime project is what pairs the two (see `windowsForLink`). Passing the maker's whole set of recordings through is what stops that sitting being counted on both sides.
 *
 * `frozenTotal` is deliberately not passed. These are the hours people logged, not the hours they were credited – the reviewer's frozen total is one number per (project, phase) and belongs on the project page, where a participant is reading their own.
 */
function hoursByUser(inputs: RegionInputs): HoursByUser {
	const phases = new Map<string, HoursByPhase>()
	const forPhase = (themeProjectId: string, phase: Phase, userId: string): HoursByPhase => {
		const key = phaseKey(themeProjectId, phase)
		let held = phases.get(key)
		if (!held) {
			held = { links: [], sessions: [], userId }
			phases.set(key, held)
		}
		return held
	}

	for (const s of inputs.sessions) forPhase(s.themeProjectId, s.phase, s.themeProject.userId).sessions.push(s)
	for (const l of inputs.links) forPhase(l.themeProjectId, l.phase, l.themeProject.userId).links.push(l)

	const hours = new Map<string, number>()
	let overlapUnknownPhases = 0
	for (const held of phases.values()) {
		const { computedTotal, hackatimeOverlapUnknown } = rollUpHours(
			held.sessions,
			held.links,
			null,
			inputs.recordings.get(held.userId) ?? emptyRecordings(),
		)
		if (hackatimeOverlapUnknown) overlapUnknownPhases += 1
		hours.set(held.userId, (hours.get(held.userId) ?? 0) + computedTotal)
	}

	return { hours, overlapUnknownPhases }
}

function aggregateByKey(inputs: RegionInputs, byUser: HoursByUser, keyOf: (timezone: string | null) => string) {
	const userKey = new Map(inputs.users.map(u => [u.id, keyOf(u.timezone)]))
	const totals = new Map<string, { users: number; hours: number }>()
	const row = (key: string) => {
		let r = totals.get(key)
		if (!r) {
			r = { hours: 0, users: 0 }
			totals.set(key, r)
		}
		return r
	}

	for (const u of inputs.users) row(userKey.get(u.id) ?? "Unknown").users += 1
	for (const [userId, hours] of byUser.hours) row(userKey.get(userId) ?? "Unknown").hours += hours
	return totals
}

// Unknown always trails, whatever its size.
const rankLast = (key: string, users: number) => (key === "Unknown" ? -1 : users)

/** Users and hours per continent/area bucket. Ranked by users. */
export async function getAreaStats(): Promise<AreaStat[]> {
	const inputs = await loadRegionInputs()
	const totals = aggregateByKey(inputs, hoursByUser(inputs), tz => regionOfTimezone(tz))
	return REGIONS.map(({ id, label }) => ({
		hours: round1(totals.get(id)?.hours ?? 0),
		id,
		label,
		users: totals.get(id)?.users ?? 0,
	})).toSorted((a, b) => rankLast(b.label, b.users) - rankLast(a.label, a.users))
}

/** Users and hours per country, from each account's timezone. Ranked by users. */
export async function getCountryStats(): Promise<CountryStat[]> {
	const inputs = await loadRegionInputs()
	const totals = aggregateByKey(inputs, hoursByUser(inputs), countryOfTimezone)
	return [...totals]
		.filter(([, t]) => t.users > 0 || t.hours > 0)
		.map(([country, t]) => ({ country, hours: round1(t.hours), users: t.users }))
		.toSorted((a, b) => rankLast(b.country, b.users) - rankLast(a.country, a.users))
}

export interface DayActivity {
	/** YYYY-MM-DD in the program timezone, as the journal stamped it. */
	day: string
	devlogs: number
	/** Journal hours that day, reviewer-adjusted where set. */
	hours: number
	/** Distinct people who wrote one of those devlogs. The denominator for a per-user reading of the same day. */
	users: number
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * Devlogs written and hours logged per day, gap-filled from the first active day to the last so the strip chart reads continuously. Days are program-timezone effective dates – the day the work counted for, not the instant it was typed.
 *
 * The distinct people behind each day come along too, because the totals and the per-user reading are the same rows and re-reading them for a second chart would be the same query twice. A person is counted once however many devlogs they wrote, so it is people rather than entries.
 */
export async function getDailyActivity(): Promise<DayActivity[]> {
	const sessions = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProject.some(project => project.deletedAt.isNull()))
		.select("effectiveDate", "hoursApproved", "hoursClaimed", "hoursSource", "id")
		// A session belongs to the project, not the person, so the user is reached through it.
		.include("themeProject", project => project.select("userId"))
		.all()

	const byDay = new Map<string, { devlogs: number; hours: number; users: Set<string> }>()
	for (const s of sessions) {
		// An orphaned session (its project hard-deleted elsewhere) is skipped and logged rather than failing the whole dashboard.
		if (!s.themeProject) {
			console.error(`[admin-analytics] session ${s.id} has no project; skipped`)
			continue
		}
		const day = s.effectiveDate
		if (!day || !DAY.test(day)) continue
		let row = byDay.get(day)
		if (!row) {
			row = { devlogs: 0, hours: 0, users: new Set<string>() }
			byDay.set(day, row)
		}
		row.devlogs += 1
		row.users.add(s.themeProject.userId)
		row.hours += journalHoursOf(s)
	}

	const days = [...byDay.keys()].toSorted()
	if (days.length === 0) return []
	const [first] = days
	const last = days.at(-1)
	if (first === undefined || last === undefined) return []
	const out: DayActivity[] = []
	for (const day of eachDayBetween(first, last)) {
		const row = byDay.get(day)
		out.push({
			day,
			devlogs: row?.devlogs ?? 0,
			hours: round1(row?.hours ?? 0),
			users: row?.users.size ?? 0,
		})
	}
	return out
}

export interface ActiveDay {
	/** YYYY-MM-DD in the program timezone. */
	day: string
	/** People whose tracked time that day reached 15 minutes. */
	users: number
}

/**
 * Daily active users – people whose tracked time on a day reached 15 minutes – and today's count.
 *
 * Derived from the sessions themselves rather than read off `UserDay`, which is the same figure stored: that table is only rebuilt when somebody writes a session, so a deployment whose `analytics:backfill` has not run reads nearly empty there, while every other chart on this page reads the sessions directly. The rule is the one `UserDay` is built on (`isActiveDay`), applied in aggregate, so the two cannot mean different things – only one of them can be stale.
 *
 * A person counts once a day however many entries they wrote, and the bar is on the day's total rather than one entry: two ten-minute entries make a day active just as one twenty-minute entry does.
 *
 * Gap-filled from the first active day through today, so a quiet day is a zero on the line rather than a missing point and the last point is today – the same day the counter beside the chart reports.
 */
export async function getDailyActiveUsers(): Promise<{ days: ActiveDay[]; today: number }> {
	const { programTimezone } = await getProgramSettings()
	const today = effectiveDateFor(new Date(), programTimezone)

	const sessions = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProject.some(project => project.deletedAt.isNull()))
		.select("createdAt", "effectiveDate", "hoursClaimed", "id")
		// A session belongs to the project, not the person, so the user is reached through it.
		.include("themeProject", project => project.select("userId"))
		.all()

	// day → (user → that person's hours that day), so the threshold is applied to a whole day rather than one entry.
	const totals = new Map<string, Map<string, number>>()
	for (const s of sessions) {
		// An orphaned session (its project hard-deleted elsewhere) is skipped and logged rather than failing the whole dashboard.
		if (!s.themeProject) {
			console.error(`[admin-analytics] session ${s.id} has no project; skipped`)
			continue
		}
		const day = s.effectiveDate ?? effectiveDateFor(parseDbTimestamp(s.createdAt), programTimezone)
		let users = totals.get(day)
		if (!users) {
			users = new Map()
			totals.set(day, users)
		}
		users.set(s.themeProject.userId, (users.get(s.themeProject.userId) ?? 0) + s.hoursClaimed)
	}

	const byDay = new Map<string, number>()
	let first: string | null = null
	for (const [day, users] of totals) {
		let active = 0
		for (const hours of users.values()) if (isActiveDay(hours)) active++
		if (active === 0) continue
		byDay.set(day, active)
		if (first === null || day < first) first = day
	}

	const activeToday = byDay.get(today) ?? 0
	if (!first) return { days: [], today: activeToday }

	const days: ActiveDay[] = []
	for (const day of eachDayBetween(first, today)) days.push({ day, users: byDay.get(day) ?? 0 })
	return { days, today: activeToday }
}

export interface GoalDayActivity {
	/** Journal hours and the people behind them, one entry per answer to the goal prompt, in `GOAL_OPTIONS` order. */
	byGoal: { goal: ParticipantGoal; hours: number; users: number }[]
	/** YYYY-MM-DD in the program timezone, as the journal stamped it. */
	day: string
}

/**
 * The same hours `getDailyActivity` counts, per day and split by what each person said they are here for.
 *
 * A separate read rather than a nested map on `DayActivity`: only one chart wants the split, and every other reader of the daily figures would carry it. It is the same rows either way – the same exclusions, the same gap-filling – so the two charts cannot disagree about a day they both draw.
 *
 * A maker who has not answered the prompt yet belongs to no line. The question is held open until it is answered, but it is asked after the first checkpoint, so the earliest days are largely people who had not been asked; reading an empty start as "nobody was working towards anything" would be reading the prompt's timing rather than the work.
 */
export async function getDailyActivityByGoal(): Promise<GoalDayActivity[]> {
	const sessions = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProject.some(project => project.deletedAt.isNull()))
		.select("effectiveDate", "hoursApproved", "hoursClaimed", "hoursSource", "id")
		.include("themeProject", project =>
			project.select("userId").include("user", user => user.select("participantGoal")),
		)
		.all()

	const byDay = new Map<string, Map<ParticipantGoal, { hours: number; users: Set<string> }>>()
	for (const s of sessions) {
		// An orphaned session (its project hard-deleted elsewhere) is skipped and logged rather than failing the whole dashboard.
		if (!s.themeProject) {
			console.error(`[admin-analytics] session ${s.id} has no project; skipped`)
			continue
		}
		if (!s.themeProject.user) {
			console.error(`[admin-analytics] session ${s.id} has no author; skipped`)
			continue
		}
		const day = s.effectiveDate
		const goal = s.themeProject.user.participantGoal
		if (!day || !DAY.test(day) || !goal) continue
		let goals = byDay.get(day)
		if (!goals) {
			goals = new Map()
			byDay.set(day, goals)
		}
		let row = goals.get(goal)
		if (!row) {
			row = { hours: 0, users: new Set<string>() }
			goals.set(goal, row)
		}
		// The person counts as active for their goal whatever the entry's source, but only a journal entry carries journal hours – a HACKATIME_TRACKED one arrives through the link, the same exclusion `getDailyActivity` makes.
		row.users.add(s.themeProject.userId)
		row.hours += journalHoursOf(s)
	}

	const days = [...byDay.keys()].toSorted()
	if (days.length === 0) return []
	const [first] = days
	const last = days.at(-1)
	if (first === undefined || last === undefined) return []
	const out: GoalDayActivity[] = []
	for (const day of eachDayBetween(first, last)) {
		const goals = byDay.get(day)
		out.push({
			byGoal: GOAL_OPTIONS.map(option => ({
				goal: option.value,
				hours: round1(goals?.get(option.value)?.hours ?? 0),
				users: goals?.get(option.value)?.users.size ?? 0,
			})),
			day,
		})
	}
	return out
}

export interface HoursBucket {
	/** Hours summed across the bucket. */
	hours: number
	/** The bucket as it reads on the axis, e.g. "10-20". */
	label: string
	/** Accounts whose total lands in this bucket. */
	participants: number
}

export interface HoursDistribution {
	buckets: HoursBucket[]
	median: number | null
	/**
	 * Phases whose Hackatime overlap could not be measured, so their hours are counted on both sides and every total here is an over-count.
	 *
	 * Non-zero is a cache that has not caught up, not a calculation that went wrong – `hackatime-sync` warms the tracked intervals every 15 minutes. Surfaced rather than silently reported as deduplicated, because a total that looks like it has been deduplicated and has not is the harder error to catch later.
	 */
	overlapUnknownPhases: number
	totalHours: number
	/** Accounts with any hours at all – the histogram's denominator. */
	withHours: number
	/** Accounts with none. Most of them: everyone who signed up and never logged a devlog. */
	withoutHours: number
}

/**
 * The upper bound of each bucket, in hours.
 *
 * Uneven, and drawn as a set of bands rather than as a continuous scale: the distribution is long-tailed, so even spacing would pile almost everyone into the first bucket. The first is open at zero because every account here has at least some hours – the zero case is counted and reported rather than binned. The trailing Infinity edge is the overflow band rather than a bound, so the tail has somewhere to land.
 */
export const HOUR_EDGES = [1, 2, 3, 5, 7, 10, 15, 20, 30, 40, 60, 80, 120, 160, 240, Number.POSITIVE_INFINITY]

/**
 * Hours per account, bucketed, for the overview's distribution.
 *
 * Reads the same ledger as the geography panels (`hoursByUser`, which runs every one of these hours through `rollUpHours`), so this and the continent and country pies are the same hours counted two ways rather than two definitions that could drift apart – which is what they used to be, and they had: this panel added both sides of a timelapse overlap the ledger subtracts.
 *
 * Accounts with no hours are a count and not a bar. At three quarters of all accounts, a zero bar would be four times every other and answer a question nobody asked.
 */
export async function getHoursDistribution(): Promise<HoursDistribution> {
	const inputs = await loadRegionInputs()
	const byUser = hoursByUser(inputs)
	const perUser = [...byUser.hours.values()].filter(h => h > 0).toSorted((a, b) => a - b)

	// One bucket per edge, so the trailing Infinity edge becomes the "160+" bar and catches the long tail.
	const last = HOUR_EDGES.length - 1
	const buckets: HoursBucket[] = HOUR_EDGES.map((upper, i) => ({
		hours: 0,
		label: i === last ? `${HOUR_EDGES[last - 1]}+` : i === 0 ? `under ${upper}` : `${HOUR_EDGES[i - 1]}-${upper}`,
		participants: 0,
	}))

	for (const hours of perUser) {
		const i = HOUR_EDGES.findIndex(upper => hours < upper)
		const bucket = buckets[i === -1 ? last : i]
		if (!bucket) continue
		bucket.participants += 1
		bucket.hours += hours
	}

	const totalHours = perUser.reduce((n, h) => n + h, 0)
	const middle = Math.floor(perUser.length / 2)
	const middleValue = perUser[middle]
	const priorValue = perUser[middle - 1]
	const median =
		middleValue === undefined
			? null
			: perUser.length % 2 === 1
				? middleValue
				: priorValue === undefined
					? null
					: (priorValue + middleValue) / 2

	return {
		buckets,
		median: median === null ? null : round1(median),
		overlapUnknownPhases: byUser.overlapUnknownPhases,
		totalHours: round1(totalHours),
		withHours: perUser.length,
		withoutHours: Math.max(0, inputs.users.length - perUser.length),
	}
}
