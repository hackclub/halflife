import { describe, expect, test } from "bun:test"
import {
	CURRENT_NPS_ROUND,
	combineNpsSummaries,
	hasUsedSite,
	isWithinFirstDay,
	NPS_ROUNDS,
	NPS_SNOOZE_MS,
	type NpsRound,
	npsSnoozeActive,
	summariseNps,
	summariseRecentNps,
} from "@/lib/nps"

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

describe("NPS_ROUNDS", () => {
	test("lists each round once, oldest first, ending at the current round", () => {
		expect(new Set(NPS_ROUNDS).size).toBe(NPS_ROUNDS.length)
		expect(NPS_ROUNDS.at(-1)).toBe(CURRENT_NPS_ROUND)
		let previous: NpsRound | null = null
		for (const round of NPS_ROUNDS) {
			if (previous !== null) expect(round).toBeGreaterThan(previous)
			previous = round
		}
	})
})

describe("isWithinFirstDay", () => {
	const now = new Date("2026-11-18T12:00:00Z")

	test("holds the prompt back for an account that joined within the day", () => {
		expect(isWithinFirstDay(new Date(now.getTime() - HOUR_MS), now)).toBe(true)
		expect(isWithinFirstDay(new Date(now.getTime() - 23 * HOUR_MS), now)).toBe(true)
	})

	test("asks once a full day has passed", () => {
		expect(isWithinFirstDay(new Date(now.getTime() - 24 * HOUR_MS), now)).toBe(false)
		expect(isWithinFirstDay(new Date(now.getTime() - 30 * 24 * HOUR_MS), now)).toBe(false)
	})
})

describe("summariseNps", () => {
	test("has no score until somebody answers", () => {
		expect(summariseNps([])).toEqual({ detractors: 0, passives: 0, promoters: 0, responses: 0, score: null })
	})

	test("splits answers into promoters, passives and detractors", () => {
		expect(summariseNps([10, 9, 8, 7, 6, 0])).toEqual({
			detractors: 2,
			passives: 2,
			promoters: 2,
			responses: 6,
			score: 0,
		})
	})

	test("subtracts the detractor share from the promoter share and rounds to a point", () => {
		expect(summariseNps([10, 10, 9, 8, 6, 5]).score).toBe(17)
	})

	test("runs from -100 to 100", () => {
		expect(summariseNps([10, 10, 9]).score).toBe(100)
		expect(summariseNps([0, 5, 6]).score).toBe(-100)
		expect(summariseNps([8, 7]).score).toBe(0)
	})

	test("ignores values outside the scale rather than guessing at them", () => {
		expect(summariseNps([11, -1, 7.5, Number.NaN, 10])).toEqual({
			detractors: 0,
			passives: 0,
			promoters: 1,
			responses: 1,
			score: 100,
		})
	})
})

describe("summariseRecentNps", () => {
	const now = new Date("2026-12-15T12:00:00Z")
	const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS)

	test("has no score until somebody answers in the window", () => {
		expect(summariseRecentNps([], now)).toEqual({ detractors: 0, passives: 0, promoters: 0, responses: 0, score: null })
	})

	test("counts only answers from the last ten days, the boundary day included", () => {
		expect(
			summariseRecentNps(
				[
					{ answeredAt: now, score: 8 },
					{ answeredAt: daysAgo(1), score: 10 },
					{ answeredAt: daysAgo(9), score: 6 },
					{ answeredAt: daysAgo(10), score: 10 },
					{ answeredAt: new Date(daysAgo(10).getTime() - 1), score: 6 },
					{ answeredAt: daysAgo(30), score: 0 },
				],
				now,
			),
		).toEqual({ detractors: 1, passives: 1, promoters: 2, responses: 4, score: 25 })
	})

	test("leaves out answers with no usable date, or a date in the future", () => {
		expect(
			summariseRecentNps(
				[
					{ answeredAt: null, score: 0 },
					{ answeredAt: new Date(Number.NaN), score: 9 },
					{ answeredAt: new Date(now.getTime() + DAY_MS), score: 0 },
					{ answeredAt: daysAgo(2), score: 10 },
				],
				now,
			),
		).toEqual({ detractors: 0, passives: 0, promoters: 1, responses: 1, score: 100 })
	})
})

describe("combineNpsSummaries", () => {
	test("pools the counts of every summary and scores the totals", () => {
		expect(
			combineNpsSummaries([
				{ detractors: 1, passives: 1, promoters: 2, responses: 4, score: 25 },
				{ detractors: 2, passives: 0, promoters: 1, responses: 3, score: -33 },
			]),
		).toEqual({ detractors: 3, passives: 1, promoters: 3, responses: 7, score: 0 })
	})

	test("a round that could not be read contributes nothing", () => {
		expect(combineNpsSummaries([null, summariseNps([10, 6])])).toEqual({
			detractors: 1,
			passives: 0,
			promoters: 1,
			responses: 2,
			score: 0,
		})
	})

	test("has no score when nothing has answered in any summary", () => {
		expect(combineNpsSummaries([])).toEqual({ detractors: 0, passives: 0, promoters: 0, responses: 0, score: null })
		expect(combineNpsSummaries([null])).toEqual({ detractors: 0, passives: 0, promoters: 0, responses: 0, score: null })
	})
})

describe("hasUsedSite", () => {
	test("an account with no session, hand-in or post has not used the site yet", () => {
		expect(hasUsedSite({ posts: false, sessions: false, submissions: false })).toBe(false)
	})

	test("any one of them is use", () => {
		expect(hasUsedSite({ posts: true, sessions: false, submissions: false })).toBe(true)
		expect(hasUsedSite({ posts: false, sessions: true, submissions: false })).toBe(true)
		expect(hasUsedSite({ posts: false, sessions: false, submissions: true })).toBe(true)
	})
})

describe("npsSnoozeActive", () => {
	const now = Date.UTC(2026, 11, 15, 12)

	test("a snooze inside the window holds the follow-up off", () => {
		expect(npsSnoozeActive(now - HOUR_MS, now)).toBe(true)
		expect(npsSnoozeActive(now - NPS_SNOOZE_MS + 1, now)).toBe(true)
	})

	test("a snooze at or past the window asks again", () => {
		expect(npsSnoozeActive(now - NPS_SNOOZE_MS, now)).toBe(false)
		expect(npsSnoozeActive(null, now)).toBe(false)
	})
})
