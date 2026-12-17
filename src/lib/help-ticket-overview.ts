import { isStaffCloseReason } from "@/lib/help-ticket-close"
import { median } from "@/lib/numbers"
import { calendarDay, DAY_MS, eachDayBetween, HOUR_MS, MINUTE_MS, wallClockFields, zonedWallTime } from "@/lib/time"

/** The ticket fields the overview reads, parsed from the database. */
export interface OverviewTicket {
	authorSlackId: string
	closedBySlackId: string | null
	/** Absent on rows from before the column existed, which read as answered. */
	closeReason?: string | null
	createdAt: Date
	id: string
	resolvedAt: Date | null
}

/** Days of the per-day charts, as on the reviews tab. */
export const TICKET_OVERVIEW_DAYS = 28

/** The window the headline figures and the "recent" backlog are read over. */
export const TICKET_RECENT_DAYS = 30

/** One throughput window: today (the program-timezone day so far), or the last 7 or 30 days rolling from now. */
export interface TicketWindow {
	/** Tickets closed in the window, by anyone. */
	closed: number
	/** Tickets closed in the window as stale from the admin tickets page. */
	closedAsStale: number
	/** Tickets closed in the window as superseded from the admin tickets page. */
	closedAsSuperseded: number
	/** Tickets closed in the window (by `resolvedAt`) within an hour of opening. */
	closedWithinHour: number
	/** The window's length in days (`1` is today, not the last 24 hours). */
	days: number
	/** Tickets closed in the window by someone other than their author, not as superseded or stale: an answered close, or a staff helped close. */
	helperClosed: number
	/** Median open-to-close time for tickets closed in the window, or null for none. */
	medianCloseMs: number | null
	/** Tickets opened in the window. */
	opened: number
	/** Tickets closed in the window by their own author ("I'm all set"), not as superseded or stale. */
	selfResolved: number
	/** Tickets opened in the window and still unresolved now. */
	stillOpen: number
}

/** One program-timezone day of the flow chart, and the recent backlog's size at its end. */
export interface TicketDay {
	/** Tickets closed that day as stale from the admin tickets page. */
	closedAsStale: number
	/** Tickets closed that day as superseded from the admin tickets page. */
	closedAsSuperseded: number
	day: string
	/** Tickets closed that day by someone other than their author, not as superseded or stale. */
	helperClosed: number
	/** Tickets opened that day and in the last-30-days set, unresolved at the day's end (now for today). */
	openAtEnd: number
	opened: number
	/** Tickets closed that day by their own author. */
	selfClosed: number
}

/** How long tickets took to close, bucketed. `maxMs` is the bucket's upper edge; the last bucket has none. */
export const CLOSE_SPEED_BUCKETS = [
	{ label: "Under 15 minutes", maxMs: 15 * MINUTE_MS },
	{ label: "15 minutes – 1 hour", maxMs: HOUR_MS },
	{ label: "1 – 4 hours", maxMs: 4 * HOUR_MS },
	{ label: "4 – 24 hours", maxMs: DAY_MS },
	{ label: "1 – 3 days", maxMs: 3 * DAY_MS },
	{ label: "Over 3 days", maxMs: null },
] as const

export interface TicketCloseSpeed {
	count: number
	label: string
}

/** The windows a helper's closures are counted over, keyed as the leaderboard's toggle names them. */
export type HelperWindow = "last30" | "last7" | "today" | "total"

/** One helper: someone who closed tickets other people opened. Self-resolutions never land here. */
export interface HelperStats {
	/** Closures per program-timezone day over the last 14 days, oldest first. */
	daily: number[]
	last7: number
	last30: number
	lastClosedAt: Date | null
	/** Median open-to-close time of this helper's closures, per window. */
	medianCloseMs: { [_ in HelperWindow]: number | null }
	slackId: string
	today: number
	total: number
}

/** One asker, busiest in the last 30 days first. */
export interface AskerStats {
	lastOpenedAt: Date | null
	opened30: number
	openedTotal: number
	slackId: string
	/** Opened in the last 30 days and still unresolved. */
	stillOpen30: number
}

export interface HelpTicketOverview {
	/** Open tickets opened in the last 30 days, by how long they have waited: under a day, 1-3 days, 3-7 days, a week to a month, a month or more. The last bucket is unreachable while the backlog is windowed at 30 days; it stays so both age bars read the same. */
	ages: [number, number, number, number, number]
	/** Askers, busiest in the last 30 days first. */
	askers: AskerStats[]
	closed30: number
	/** Tickets closed in the last 30 days by how long they took, in `CLOSE_SPEED_BUCKETS` order. */
	closeSpeed: TicketCloseSpeed[]
	/** The last 28 program-timezone days, oldest first, today included. */
	daily: TicketDay[]
	/**
	 * Tickets opened by weekday (Monday first) and hour of day in the program timezone, over the last 30 days: `heatmap[weekday][hour]`.
	 */
	heatmap: number[][]
	/** Helpers, busiest in the last 7 days first. */
	helpers: HelperStats[]
	/** Median wait of the recent backlog, or null when it is empty. */
	medianWaitMs: number | null
	/** Longest wait in the recent backlog, or null when it is empty. */
	oldestWaitMs: number | null
	opened30: number
	/** Tickets opened in the last 30 days and still unresolved now. The tickets table also carries older unresolved rows (the pre-launch backfill, answered in Slack before the buttons existed), which this tab leaves out on purpose. */
	openNow: number
	/** Tickets opened in the last 30 days whose author had opened an earlier ticket at any point. */
	repeatOpened30: number
	/** Distinct askers in the last 30 days. */
	uniqueAskers30: number
	windows: TicketWindow[]
}

/** The instant the program-timezone day containing `now` starts. */
const startOfDayMs = (now: Date, timeZone: string): number => {
	const [year, month, date] = calendarDay(now, timeZone).split("-").map(Number)
	return zonedWallTime(Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1), timeZone).getTime()
}

/** The instant a `YYYY-MM-DD` day ends in the program timezone, or `now` for today. */
const endOfDayMs = (day: string, nowMs: number, timeZone: string): number => {
	const [year, month, date] = day.split("-").map(Number)
	return Math.min(nowMs, zonedWallTime(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + 1), timeZone).getTime())
}

/** Open-to-close time of a closed ticket. */
const closeMsOf = (ticket: OverviewTicket): number =>
	(ticket.resolvedAt?.getTime() ?? ticket.createdAt.getTime()) - ticket.createdAt.getTime()

/** Whether the ticket's author closed it themselves. */
const isSelfResolved = (ticket: OverviewTicket): boolean =>
	ticket.closedBySlackId !== null && ticket.closedBySlackId === ticket.authorSlackId

/** Whether the ticket closed as superseded from the admin tickets page. */
const isSuperseded = (ticket: OverviewTicket): boolean => ticket.closeReason === "superseded"

/** Whether the ticket closed as stale from the admin tickets page. */
const isStale = (ticket: OverviewTicket): boolean => ticket.closeReason === "stale"

/**
 * The help-ticket queues as they stand, and how they have been moving.
 *
 * Two clocks run here, as on the reviews tab: the last 28 program-timezone days for the charts, and the last 30 rolling
 * days for the headline windows – the 28 so the first day starts inside the 30-day fetch and is never half-counted. The
 * "recent backlog" is deliberately windowed: the table was seeded by backfilling the channel's history, and questions
 * answered in their threads before the resolution buttons existed were never marked closed, so an all-time open count
 * would mostly measure that seeding. Every backlog figure here counts only tickets opened in the last 30 days, which
 * the buttons have governed for their whole lives.
 *
 * Closures are counted by `resolvedAt`, openings by `createdAt`, on the day each happened. A self-resolution (the
 * author clicking "I'm all set") is reported apart from a helper's close everywhere, and never earns the author a
 * place on the helpers board, matching the daily Slack summary's leaderboard. Closures as superseded or stale from
 * the admin tickets page sit apart from both, so a clear-out never reads as help given, while a staff helped close
 * still counts as a helper's.
 */
export function buildHelpTicketOverview(
	tickets: readonly OverviewTicket[],
	now: Date,
	timeZone: string,
): HelpTicketOverview {
	const nowMs = now.getTime()
	const todayStart = startOfDayMs(now, timeZone)
	const since30 = nowMs - TICKET_RECENT_DAYS * DAY_MS
	const since7 = nowMs - 7 * DAY_MS

	const opened30List = tickets.filter(ticket => ticket.createdAt.getTime() >= since30)
	const closedRows = tickets.filter(ticket => ticket.resolvedAt !== null)
	const closed30Rows = closedRows.filter(ticket => (ticket.resolvedAt?.getTime() ?? 0) >= since30)
	const openRecent = opened30List.filter(ticket => ticket.resolvedAt === null)

	const waits = openRecent.map(ticket => nowMs - ticket.createdAt.getTime())
	const ages: [number, number, number, number, number] = [0, 0, 0, 0, 0]
	for (const wait of waits)
		ages[wait < DAY_MS ? 0 : wait < 3 * DAY_MS ? 1 : wait < 7 * DAY_MS ? 2 : wait < 30 * DAY_MS ? 3 : 4] += 1

	const windows: TicketWindow[] = [1, 7, 30].map(days => {
		const from = days === 1 ? todayStart : nowMs - days * DAY_MS
		const opened = tickets.filter(ticket => ticket.createdAt.getTime() >= from)
		const closed = closedRows.filter(ticket => (ticket.resolvedAt?.getTime() ?? 0) >= from)
		return {
			closed: closed.length,
			closedAsStale: closed.filter(isStale).length,
			closedAsSuperseded: closed.filter(isSuperseded).length,
			closedWithinHour: closed.filter(ticket => closeMsOf(ticket) <= HOUR_MS).length,
			days,
			helperClosed: closed.filter(ticket => !isSelfResolved(ticket) && !isSuperseded(ticket) && !isStale(ticket))
				.length,
			medianCloseMs: median(closed.map(closeMsOf)),
			opened: opened.length,
			selfResolved: closed.filter(ticket => isSelfResolved(ticket) && !isSuperseded(ticket) && !isStale(ticket)).length,
			stillOpen: opened.filter(ticket => ticket.resolvedAt === null).length,
		}
	})

	const dayKeys = eachDayBetween(
		calendarDay(new Date(nowMs - (TICKET_OVERVIEW_DAYS - 1) * DAY_MS), timeZone),
		calendarDay(now, timeZone),
	)
	const daily: TicketDay[] = dayKeys.map(day => ({
		closedAsStale: 0,
		closedAsSuperseded: 0,
		day,
		helperClosed: 0,
		openAtEnd: 0,
		opened: 0,
		selfClosed: 0,
	}))
	const byDay = new Map(daily.map(row => [row.day, row]))
	for (const ticket of tickets) {
		const openedRow = byDay.get(calendarDay(ticket.createdAt, timeZone))
		if (openedRow) openedRow.opened += 1
		if (!ticket.resolvedAt) continue
		const closedRow = byDay.get(calendarDay(ticket.resolvedAt, timeZone))
		if (!closedRow) continue
		if (isSuperseded(ticket)) closedRow.closedAsSuperseded += 1
		else if (isStale(ticket)) closedRow.closedAsStale += 1
		else if (isSelfResolved(ticket)) closedRow.selfClosed += 1
		else closedRow.helperClosed += 1
	}
	for (const row of daily) {
		const at = endOfDayMs(row.day, nowMs, timeZone)
		row.openAtEnd = opened30List.filter(
			ticket => ticket.createdAt.getTime() <= at && (ticket.resolvedAt === null || ticket.resolvedAt.getTime() > at),
		).length
	}

	const closeSpeed: TicketCloseSpeed[] = CLOSE_SPEED_BUCKETS.map(bucket => ({ count: 0, label: bucket.label }))
	for (const ticket of closed30Rows) {
		const took = closeMsOf(ticket)
		const bucket = CLOSE_SPEED_BUCKETS.findIndex(b => b.maxMs !== null && took <= b.maxMs)
		const row = closeSpeed[bucket === -1 ? closeSpeed.length - 1 : bucket]
		if (row) row.count += 1
	}

	// Helpers: closures by someone other than the author, with the daily rhythm over the last 14 program-timezone days.
	const helperDays = eachDayBetween(calendarDay(new Date(nowMs - 13 * DAY_MS), timeZone), calendarDay(now, timeZone))
	const helperDayIndex = new Map(helperDays.map((day, i) => [day, i]))
	const helperRows = new Map<string, HelperStats & { turnarounds: { [_ in HelperWindow]: number[] } }>()
	for (const ticket of closedRows) {
		if (!ticket.closedBySlackId || isSelfResolved(ticket) || isStaffCloseReason(ticket.closeReason ?? null)) continue
		const { resolvedAt } = ticket
		if (!resolvedAt) continue
		const existing = helperRows.get(ticket.closedBySlackId)
		const row =
			existing
			?? ({
				daily: Array.from({ length: helperDayIndex.size }, () => 0),
				last7: 0,
				last30: 0,
				lastClosedAt: null,
				medianCloseMs: { last7: null, last30: null, today: null, total: null },
				slackId: ticket.closedBySlackId,
				today: 0,
				total: 0,
				turnarounds: { last7: [], last30: [], today: [], total: [] },
			} satisfies HelperStats & { turnarounds: { [_ in HelperWindow]: number[] } })
		if (!existing) helperRows.set(ticket.closedBySlackId, row)
		const at = resolvedAt.getTime()
		const took = closeMsOf(ticket)
		row.total += 1
		row.turnarounds.total.push(took)
		if (at >= todayStart) {
			row.today += 1
			row.turnarounds.today.push(took)
		}
		if (at >= since7) {
			row.last7 += 1
			row.turnarounds.last7.push(took)
		}
		if (at >= since30) {
			row.last30 += 1
			row.turnarounds.last30.push(took)
		}
		const slot = helperDayIndex.get(calendarDay(resolvedAt, timeZone))
		if (slot !== undefined) row.daily[slot] = (row.daily[slot] ?? 0) + 1
		if (!row.lastClosedAt || resolvedAt > row.lastClosedAt) row.lastClosedAt = resolvedAt
	}
	const helpers: HelperStats[] = [...helperRows.values()]
		.map(({ turnarounds, ...row }) => ({
			...row,
			medianCloseMs: {
				last7: median(turnarounds.last7),
				last30: median(turnarounds.last30),
				today: median(turnarounds.today),
				total: median(turnarounds.total),
			},
		}))
		.toSorted(
			(a, b) => b.last7 - a.last7 || b.last30 - a.last30 || b.total - a.total || a.slackId.localeCompare(b.slackId),
		)

	// Askers, and how many of the recent tickets are repeats: a ticket is a repeat when its author had opened any
	// earlier ticket, however long ago. Oldest first within each author; ties break by id, as on the reviews tab.
	const askerRows = new Map<string, AskerStats>()
	for (const ticket of tickets) {
		const existing = askerRows.get(ticket.authorSlackId)
		const row =
			existing
			?? ({
				lastOpenedAt: null,
				opened30: 0,
				openedTotal: 0,
				slackId: ticket.authorSlackId,
				stillOpen30: 0,
			} satisfies AskerStats)
		if (!existing) askerRows.set(ticket.authorSlackId, row)
		row.openedTotal += 1
		if (!row.lastOpenedAt || ticket.createdAt > row.lastOpenedAt) row.lastOpenedAt = ticket.createdAt
		if (ticket.createdAt.getTime() >= since30) {
			row.opened30 += 1
			if (ticket.resolvedAt === null) row.stillOpen30 += 1
		}
	}
	const askers = [...askerRows.values()].toSorted(
		(a, b) => b.opened30 - a.opened30 || b.openedTotal - a.openedTotal || a.slackId.localeCompare(b.slackId),
	)

	const seen = new Map<string, number>()
	let repeatOpened30 = 0
	const oldestFirst = tickets.toSorted(
		(a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
	)
	for (const ticket of oldestFirst) {
		const prior = seen.get(ticket.authorSlackId) ?? 0
		if (prior > 0 && ticket.createdAt.getTime() >= since30) repeatOpened30 += 1
		seen.set(ticket.authorSlackId, prior + 1)
	}

	// When tickets open: weekday (Monday first) by hour of day, in the program timezone, over the recent window.
	const heatmap: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
	for (const ticket of opened30List) {
		const [year, month, date, hour] = wallClockFields(ticket.createdAt, timeZone)
		const weekday = new Date(Date.UTC(year ?? 0, month ?? 0, date ?? 1)).getUTCDay()
		const row = heatmap[(weekday + 6) % 7]
		if (row) row[hour ?? 0] = (row[hour ?? 0] ?? 0) + 1
	}

	return {
		ages,
		askers,
		closed30: closed30Rows.length,
		closeSpeed,
		daily,
		heatmap,
		helpers,
		medianWaitMs: median(waits),
		oldestWaitMs: waits.length === 0 ? null : Math.max(...waits),
		opened30: opened30List.length,
		openNow: openRecent.length,
		repeatOpened30,
		uniqueAskers30: new Set(opened30List.map(ticket => ticket.authorSlackId)).size,
		windows,
	}
}
