import { describe, expect, test } from "bun:test"
import {
	GRANT_CARD_PURPOSE_MAX,
	grantCardAmountCents,
	grantCardCapUsd,
	grantCardFingerprint,
	grantCardInstructions,
	grantCardPurpose,
	grantReturnCapUsd,
	merchantIdsEqual,
	normalizeMerchantIds,
	PRIZE_GRANT_CARD_PURPOSE,
	remainingAfterCancelledCards,
} from "@/lib/grant-card-policy"

describe("grant card policy", () => {
	test("pays the BOM total, including tax and shipping, when it is under the cap", () => {
		expect(grantCardAmountCents([{ quantity: 2, unitCostUsd: 4.25 }], 1.5, 65)).toBe(1000)
		expect(grantCardAmountCents([{ quantity: 1, unitCostUsd: 0.1 }], 0, 30)).toBe(10)
	})

	test("never pays more than the cap, however large the BOM", () => {
		expect(grantCardAmountCents([{ quantity: 10, unitCostUsd: 20 }], 5, 30)).toBe(3000)
		expect(grantCardAmountCents([{ quantity: 1, unitCostUsd: 500 }], 0, 100)).toBe(10_000)
	})

	test("an empty BOM is worth nothing", () => {
		expect(grantCardAmountCents([], 12, 30)).toBe(0)
	})

	test("the cap is the lower of the approved grant and the tier's maximum", () => {
		expect(grantCardCapUsd(30, 1)).toBe(30)
		expect(grantCardCapUsd(65, 1)).toBe(30)
		expect(grantCardCapUsd(30, 2)).toBe(30)
		expect(grantCardCapUsd(null, 2)).toBe(0)
	})

	test("a Tier 1 Week 1 starter is capped at the parts + PCB target, $33, not its $30 tier grant", () => {
		expect(grantCardCapUsd(30, 1, true)).toBe(33)
		expect(grantCardCapUsd(30, 1, false)).toBe(30)
	})

	test("the starter cap applies only to Tier 1", () => {
		expect(grantCardCapUsd(30, 2, true)).toBe(30)
	})

	test("return coins cap at the lower of tier and approved grant, starter margin excluded", () => {
		expect(grantReturnCapUsd(30, 1)).toBe(30)
		expect(grantReturnCapUsd(10, 1)).toBe(10)
		expect(grantReturnCapUsd(65, 1)).toBe(30)
		expect(grantReturnCapUsd(30, null)).toBeNull()
	})

	test("a project with no tier has no cap to hold it to", () => {
		expect(grantCardCapUsd(30, null)).toBeNull()
	})

	test("the purpose is the short constant HCB fits in a row", () => {
		expect(grantCardPurpose()).toBe("Half Life parts")
		expect(grantCardPurpose().length).toBeLessThanOrEqual(30)
	})

	test("the purpose names the project after the parts line", () => {
		expect(grantCardPurpose("Blinky")).toBe("Half Life parts – Blinky")
	})

	test("a name that fits the room left is kept whole, and the purpose is exactly 30 characters", () => {
		const purpose = grantCardPurpose("Twelve chars")
		expect(purpose).toBe("Half Life parts – Twelve chars")
		expect(purpose.length).toBe(30)
	})

	test("a longer name is cut to fit, with an ellipsis, and never passes 30 characters", () => {
		const purpose = grantCardPurpose("A very long project name")
		expect(purpose).toBe("Half Life parts – A very long…")
		expect(purpose.length).toBe(30)
	})

	test("a name made of emoji is cut on whole characters, not halves", () => {
		const purpose = grantCardPurpose("🔧".repeat(20))
		expect(purpose).toBe(`Half Life parts – ${"🔧".repeat(5)}…`)
		expect(purpose.length).toBeLessThanOrEqual(30)
	})

	test("the name is tidied, and an empty one falls back to the bare line", () => {
		expect(grantCardPurpose("  Blinky\n  rig  ")).toBe("Half Life parts – Blinky rig")
		expect(grantCardPurpose("   ")).toBe("Half Life parts")
		expect(grantCardPurpose(null)).toBe("Half Life parts")
	})

	test("a custom prefix carries its own bare line and still fits HCB's limit", () => {
		expect(grantCardPurpose("Iron", PRIZE_GRANT_CARD_PURPOSE)).toBe("Half Life prize – Iron")
		expect(grantCardPurpose(null, PRIZE_GRANT_CARD_PURPOSE)).toBe("Half Life prize")
		expect(grantCardPurpose("A very long item name", PRIZE_GRANT_CARD_PURPOSE)).toHaveLength(GRANT_CARD_PURPOSE_MAX)
	})

	test("the instructions name the project and carry its link when an origin is known", () => {
		expect(grantCardInstructions("Bloom", "prj_1", "https://halflife.hackclub.com")).toBe(
			"Parts for Bloom – https://halflife.hackclub.com/projects/prj_1",
		)
		expect(grantCardInstructions("Bloom", "prj_1", null)).toBe("Parts for Bloom")
	})

	test("the fingerprint ignores order but notices a changed amount or email", () => {
		const a = grantCardFingerprint([
			{ amountCents: 100, email: "a@example.com", projectId: "p1" },
			{ amountCents: 200, email: "b@example.com", projectId: "p2" },
		])
		const b = grantCardFingerprint([
			{ amountCents: 200, email: "B@Example.com", projectId: "p2" },
			{ amountCents: 100, email: "a@example.com", projectId: "p1" },
		])
		expect(a).toBe(b)
		expect(a).not.toBe(
			grantCardFingerprint([
				{ amountCents: 101, email: "a@example.com", projectId: "p1" },
				{ amountCents: 200, email: "b@example.com", projectId: "p2" },
			]),
		)
	})
})

describe("merchant allowlists", () => {
	test("trims blanks and duplicates without changing the order", () => {
		expect(normalizeMerchantIds([" AAA ", "BBB", "AAA", ""])).toEqual(["AAA", "BBB"])
	})

	test("two lists match as sets, and an empty list is a real answer", () => {
		expect(merchantIdsEqual(["AAA", "BBB"], ["BBB", "AAA"])).toBe(true)
		expect(merchantIdsEqual(["AAA"], ["AAA", "BBB"])).toBe(false)
		expect(merchantIdsEqual([], [])).toBe(true)
		expect(merchantIdsEqual([], ["AAA"])).toBe(false)
	})
})

describe("remainingAfterCancelledCards", () => {
	test("takes what a cancelled card spent off the reissue", () => {
		expect(remainingAfterCancelledCards(3000, [{ spentCents: 2500 }])).toBe(500)
		expect(remainingAfterCancelledCards(3000, [{ spentCents: 0 }])).toBe(3000)
	})

	test("sums several cancelled cards", () => {
		expect(remainingAfterCancelledCards(3000, [{ spentCents: 1000 }, { spentCents: 500 }])).toBe(1500)
	})

	test("never asks for a negative card", () => {
		expect(remainingAfterCancelledCards(1000, [{ spentCents: 2500 }])).toBe(0)
	})

	test("an unknown spend pays nothing more rather than everything again", () => {
		expect(remainingAfterCancelledCards(3000, [{ spentCents: null }])).toBe(0)
	})
})
