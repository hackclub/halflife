import { describe, expect, test } from "bun:test"
import { rollUpHours } from "@/lib/hours-rollup"

const link = (cachedSeconds: number, claimedSecondsAtReview: number | null) => ({
	cachedSeconds,
	claimedSecondsAtReview,
	hackatimeProject: "firmware",
	hoursApproved: 6,
})

describe("a reviewed Hackatime link", () => {
	test("counts work done after the cut on top of the reviewer's figure", () =>
		expect(rollUpHours([], [link(18 * 3600, 10 * 3600)], null).hackatimeHours).toBe(14))
	test("never drops below the figure when the tracked time falls", () =>
		expect(rollUpHours([], [link(9 * 3600, 10 * 3600)], null).hackatimeHours).toBe(6))
	test("keeps the figure alone when nothing was recorded at the cut", () =>
		expect(rollUpHours([], [link(18 * 3600, null)], null).hackatimeHours).toBe(6))
})
