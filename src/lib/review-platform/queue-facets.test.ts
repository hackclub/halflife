import { describe, expect, test } from "bun:test"
import { queueWaits } from "@/lib/review-platform/queue-facets"
import { DAY_MS } from "@/lib/time"

const NOW = Date.UTC(2026, 11, 15, 12)
const daysAgo = (days: number): number => NOW - days * DAY_MS

describe("queueWaits", () => {
	test("nothing waiting has no waits", () => {
		expect(queueWaits([], NOW)).toBeNull()
	})

	test("oldest is the largest age, median the middle one", () => {
		expect(queueWaits([daysAgo(1), daysAgo(286), daysAgo(10)], NOW)).toEqual({ medianDays: 10, oldestDays: 286 })
	})

	test("an even count takes the upper median", () => {
		expect(queueWaits([daysAgo(2), daysAgo(8)], NOW)).toEqual({ medianDays: 8, oldestDays: 8 })
	})

	test("part-days round down and future timestamps clamp to zero", () => {
		expect(queueWaits([NOW - DAY_MS / 2, NOW + DAY_MS], NOW)).toEqual({ medianDays: 0, oldestDays: 0 })
	})
})
