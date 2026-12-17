import { describe, expect, test } from "bun:test"
import { buildHelpTicketOverview, type OverviewTicket, TICKET_OVERVIEW_DAYS } from "@/lib/help-ticket-overview"
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/lib/time"

const NOW = new Date("2026-12-03T12:00:00Z")
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const daysAgo = (days: number) => ago(days * DAY_MS)

let seq = 0
const ticket = (overrides: Partial<OverviewTicket> = {}): OverviewTicket => ({
	authorSlackId: "author-1",
	closedBySlackId: null,
	createdAt: daysAgo(0.5),
	id: `ticket-${seq++}`,
	resolvedAt: null,
	...overrides,
})

/** A ticket closed by a helper (or by its author, when `byAuthor`) `tookMs` after opening, resolved `resolvedAgoMs` ago. */
const closed = (tookMs: number, resolvedAgoMs: number, byAuthor = false): OverviewTicket => {
	const resolvedAt = ago(resolvedAgoMs)
	return ticket({
		closedBySlackId: byAuthor ? "author-1" : "helper-1",
		createdAt: new Date(resolvedAt.getTime() - tookMs),
		resolvedAt,
	})
}

describe("buildHelpTicketOverview", () => {
	test("buckets the recent backlog by wait, and leaves older open tickets out of it", () => {
		const overview = buildHelpTicketOverview(
			[
				ticket({ createdAt: daysAgo(0.2) }),
				ticket({ createdAt: daysAgo(2) }),
				ticket({ createdAt: daysAgo(5) }),
				ticket({ createdAt: daysAgo(9) }),
				// Still open but opened long before the window, like a pre-launch backfill row: not backlog here.
				ticket({ createdAt: daysAgo(40) }),
				closed(3 * DAY_MS, daysAgo(1).getTime() - NOW.getTime() + 4 * DAY_MS),
			],
			NOW,
			"UTC",
		)
		expect(overview.ages).toEqual([1, 1, 1, 1, 0])
		expect(overview.openNow).toBe(4)
		expect(overview.oldestWaitMs).toBe(9 * DAY_MS)
		// Waits of 0.2, 2, 5 and 9 days: the median is the mean of the middle two.
		expect(overview.medianWaitMs).toBe(((2 + 5) / 2) * DAY_MS)
	})

	test("cuts the windows today, rolling 7 and rolling 30 days, each from its own clock", () => {
		const overview = buildHelpTicketOverview(
			[
				// Opened today, closed by a helper within the hour.
				closed(30 * MINUTE_MS, HOUR_MS),
				// Opened two days ago, self-resolved after two hours.
				closed(2 * HOUR_MS, 2 * DAY_MS, true),
				// Opened ten days ago, closed three days later, five days ago.
				closed(3 * DAY_MS, 5 * DAY_MS),
				// Opened today and still waiting.
				ticket({ createdAt: ago(2 * HOUR_MS) }),
				// Closed forty days ago: outside every window.
				closed(DAY_MS, 40 * DAY_MS),
			],
			NOW,
			"UTC",
		)
		const [today, week, month] = overview.windows
		expect(today).toEqual({
			closed: 1,
			closedAsStale: 0,
			closedAsSuperseded: 0,
			closedWithinHour: 1,
			days: 1,
			helperClosed: 1,
			medianCloseMs: 30 * MINUTE_MS,
			opened: 2,
			selfResolved: 0,
			stillOpen: 1,
		})
		expect(week).toEqual({
			closed: 3,
			closedAsStale: 0,
			closedAsSuperseded: 0,
			closedWithinHour: 1,
			days: 7,
			helperClosed: 2,
			medianCloseMs: 2 * HOUR_MS,
			opened: 3,
			selfResolved: 1,
			stillOpen: 1,
		})
		expect(month?.opened).toBe(4)
		expect(month?.closed).toBe(3)
		expect(month?.medianCloseMs).toBe(2 * HOUR_MS)
	})

	test("lays out the last 28 days and rebuilds the backlog at each day's end", () => {
		const overview = buildHelpTicketOverview(
			[
				// Opened two days ago, closed by a helper a day later.
				closed(DAY_MS, DAY_MS),
				// Opened yesterday (self-resolved today) and one still waiting since yesterday.
				closed(20 * HOUR_MS, 4 * HOUR_MS, true),
				ticket({ createdAt: daysAgo(1) }),
			],
			NOW,
			"UTC",
		)
		expect(overview.daily).toHaveLength(TICKET_OVERVIEW_DAYS)
		expect(overview.daily.at(0)?.day).toBe("2026-11-06")
		expect(overview.daily.find(d => d.day === "2026-12-01")).toMatchObject({
			helperClosed: 0,
			openAtEnd: 1,
			opened: 1,
			selfClosed: 0,
		})
		expect(overview.daily.find(d => d.day === "2026-12-02")).toMatchObject({
			helperClosed: 1,
			openAtEnd: 2,
			opened: 2,
			selfClosed: 0,
		})
		expect(overview.daily.at(-1)).toMatchObject({
			day: "2026-12-03",
			helperClosed: 0,
			openAtEnd: 1,
			opened: 0,
			selfClosed: 1,
		})
	})

	test("boards helpers apart from self-resolutions, over today, 7, 30 days and all time", () => {
		const overview = buildHelpTicketOverview(
			[
				closed(30 * MINUTE_MS, HOUR_MS),
				closed(2 * HOUR_MS, 2 * DAY_MS),
				closed(DAY_MS, 40 * DAY_MS),
				ticket({
					authorSlackId: "author-9",
					closedBySlackId: "author-9",
					createdAt: daysAgo(3),
					resolvedAt: daysAgo(2),
				}),
			],
			NOW,
			"UTC",
		)
		expect(overview.helpers.map(h => h.slackId)).toEqual(["helper-1"])
		const [helper] = overview.helpers
		expect(helper).toMatchObject({ last7: 2, last30: 2, today: 1, total: 3 })
		expect(helper?.medianCloseMs.today).toBe(30 * MINUTE_MS)
		expect(helper?.medianCloseMs.last7).toBe((30 * MINUTE_MS + 2 * HOUR_MS) / 2)
		expect(helper?.medianCloseMs.total).toBe(2 * HOUR_MS)
		expect(helper?.daily).toHaveLength(14)
		expect(helper?.daily.at(-1)).toBe(1)
		expect(helper?.lastClosedAt).toEqual(ago(HOUR_MS))
	})

	test("tallies askers and counts a ticket as a repeat once its author has asked before", () => {
		const overview = buildHelpTicketOverview(
			[
				ticket({ authorSlackId: "author-1", createdAt: daysAgo(40) }),
				ticket({ authorSlackId: "author-1", createdAt: daysAgo(2) }),
				ticket({
					authorSlackId: "author-1",
					closedBySlackId: "helper-1",
					createdAt: daysAgo(1),
					resolvedAt: daysAgo(0.5),
				}),
				ticket({ authorSlackId: "author-2", createdAt: daysAgo(1) }),
			],
			NOW,
			"UTC",
		)
		expect(overview.uniqueAskers30).toBe(2)
		// Two of author-1's tickets in the window follow an earlier one; author-2's is a first ask.
		expect(overview.repeatOpened30).toBe(2)
		expect(overview.askers.map(a => [a.slackId, a.opened30, a.openedTotal, a.stillOpen30])).toEqual([
			["author-1", 2, 3, 1],
			["author-2", 1, 1, 1],
		])
	})

	test("buckets closed tickets by how long they took", () => {
		const overview = buildHelpTicketOverview(
			[
				closed(5 * MINUTE_MS, DAY_MS),
				closed(30 * MINUTE_MS, DAY_MS),
				closed(2 * HOUR_MS, DAY_MS),
				closed(12 * HOUR_MS, DAY_MS),
				closed(2 * DAY_MS, 3 * DAY_MS),
				closed(5 * DAY_MS, 6 * DAY_MS),
				// Closed long ago: outside the 30 days.
				closed(5 * MINUTE_MS, 40 * DAY_MS),
			],
			NOW,
			"UTC",
		)
		expect(overview.closeSpeed.map(b => b.count)).toEqual([1, 1, 1, 1, 1, 1])
		expect(overview.closed30).toBe(6)
	})

	test("places openings on the weekday and hour they happened in the program timezone", () => {
		// 2026-12-03 is a Thursday; 14:00 UTC is 09:00 in New York (EST, UTC-5).
		const at = new Date("2026-12-03T14:00:00+00:00")
		const tickets = [ticket({ createdAt: at })]
		const utc = buildHelpTicketOverview(tickets, new Date("2026-12-03T15:00:00Z"), "UTC")
		expect(utc.heatmap[3]?.[14]).toBe(1)
		const ny = buildHelpTicketOverview(tickets, new Date("2026-12-03T15:00:00Z"), "America/New_York")
		expect(ny.heatmap[3]?.[9]).toBe(1)
		expect(ny.heatmap.flat().reduce((n, c) => n + c, 0)).toBe(1)
	})

	test("is empty rather than failing when there are no tickets", () => {
		const overview = buildHelpTicketOverview([], NOW, "UTC")
		expect(overview.ages).toEqual([0, 0, 0, 0, 0])
		expect(overview.askers).toEqual([])
		expect(overview.closeSpeed.every(b => b.count === 0)).toBe(true)
		expect(overview.daily).toHaveLength(TICKET_OVERVIEW_DAYS)
		expect(overview.daily.every(d => d.opened === 0 && d.openAtEnd === 0)).toBe(true)
		expect(overview.helpers).toEqual([])
		expect(overview.heatmap).toHaveLength(7)
		expect(overview.heatmap.every(row => row.every(c => c === 0))).toBe(true)
		expect(overview.medianWaitMs).toBeNull()
		expect(overview.oldestWaitMs).toBeNull()
		expect(overview.windows.every(w => w.opened === 0 && w.closed === 0)).toBe(true)
	})

	test("keeps staff closes off the helpers' board, though the ticket is still closed", () => {
		const overview = buildHelpTicketOverview(
			[
				closed(30 * MINUTE_MS, HOUR_MS),
				{ ...closed(DAY_MS, HOUR_MS), closeReason: "helped" },
				{ ...closed(DAY_MS, HOUR_MS), closeReason: "stale" },
				{ ...closed(DAY_MS, 2 * HOUR_MS), closeReason: "superseded" },
			],
			NOW,
			"UTC",
		)
		expect(overview.helpers.map(h => h.slackId)).toEqual(["helper-1"])
		expect(overview.helpers[0]).toMatchObject({ today: 1, total: 1 })
		// The breakdown counts the helped close as a helper's, and superseded and stale each in their own column.
		const [today] = overview.windows
		expect(today).toMatchObject({
			closed: 4,
			closedAsStale: 1,
			closedAsSuperseded: 1,
			helperClosed: 2,
			selfResolved: 0,
		})
		expect(overview.daily.at(-1)).toMatchObject({
			closedAsStale: 1,
			closedAsSuperseded: 1,
			helperClosed: 2,
			selfClosed: 0,
		})
	})
})
