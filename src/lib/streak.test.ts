import { describe, expect, test } from "bun:test"

// streak.ts imports the Prisma client at module load, which refuses to boot without a DATABASE_URL. The pure readers under test never query it, so a placeholder (never dialled, the pool is lazy) is all the import needs in a bare checkout.
process.env.DATABASE_URL ??= "postgresql://placeholder:placeholder@localhost:5432/placeholder"

const { streakAsOf, streakFromDays } = await import("@/lib/streak")

describe("streakFromDays", () => {
	test("no days is no streak", () => {
		expect(streakFromDays([])).toEqual({ current: 0, lastDate: null, longest: 0 })
	})

	test("one day is a streak of one, ending today", () => {
		expect(streakFromDays(["2026-12-09"])).toEqual({ current: 1, lastDate: "2026-12-09", longest: 1 })
	})

	test("consecutive days accumulate", () => {
		expect(streakFromDays(["2026-12-09", "2026-12-08", "2026-12-07"])).toEqual({
			current: 3,
			lastDate: "2026-12-09",
			longest: 3,
		})
	})

	test("one missed day does not break the run (grace of 1), two do", () => {
		expect(streakFromDays(["2026-12-09", "2026-12-07"])).toEqual({
			current: 2,
			lastDate: "2026-12-09",
			longest: 2,
		})
		expect(streakFromDays(["2026-12-09", "2026-12-06"])).toEqual({
			current: 1,
			lastDate: "2026-12-09",
			longest: 1,
		})
	})

	test("the current streak is the run reaching the newest day, even when an older run was longer", () => {
		expect(streakFromDays(["2026-12-09", "2026-12-08", "2026-12-05", "2026-12-04", "2026-12-03"])).toEqual({
			current: 2,
			lastDate: "2026-12-09",
			longest: 3,
		})
	})

	test("runs cross month and leap-day boundaries by calendar date", () => {
		expect(streakFromDays(["2026-12-01", "2026-11-30"]).current).toBe(2)
		expect(streakFromDays(["2024-03-01", "2024-02-29", "2024-02-28"]).current).toBe(3)
	})
})

describe("streakAsOf", () => {
	const stored = { currentStreak: 5, lastStreakDate: "2026-12-06" }

	test("no recorded day reads as no streak", () => {
		expect(streakAsOf({ currentStreak: 5, lastStreakDate: null }, "2026-12-09")).toBe(0)
	})

	test("the streak reads live through today and the grace day, then expires", () => {
		expect(streakAsOf(stored, "2026-12-06")).toBe(5)
		expect(streakAsOf(stored, "2026-12-07")).toBe(5)
		expect(streakAsOf(stored, "2026-12-08")).toBe(5)
		expect(streakAsOf(stored, "2026-12-09")).toBe(0)
	})

	test("a last day in the future (clock skew) does not expire the streak", () => {
		expect(streakAsOf(stored, "2026-12-01")).toBe(5)
	})
})
