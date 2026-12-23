import { describe, expect, test } from "bun:test"
import { draftedOverride } from "@/components/review/decision-hours"

const settled = { hackatimeOverlapUnknown: false, hackatimePairOverlapUnknown: false, hackatimeStale: false }

describe("draftedOverride", () => {
	test("counts while Hackatime is unsettled", () => {
		expect(draftedOverride("12", { ...settled, hackatimeStale: true })).toBe(12)
		expect(draftedOverride("0", { ...settled, hackatimeOverlapUnknown: true })).toBe(0)
		expect(draftedOverride(" ", { ...settled, hackatimeStale: true })).toBeNull()
	})

	test("a figure left over from an unsettled reading is not sent once its box is gone", () => {
		expect(draftedOverride("12", settled)).toBeNull()
	})
})
