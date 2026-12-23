import { describe, expect, test } from "bun:test"
import { chooseProjectCard, earlierCardSpendCents, grantCardTopUpCharge } from "@/lib/grant-card-topup-policy"

describe("grantCardTopUpCharge", () => {
	test("a card under its tier limit tops up free", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 500,
			earlierSpentCents: 0,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.chargedCoins).toBe(0)
		expect(charge.excessCents).toBe(0)
		expect(charge.grantedAfterCents).toBe(2500)
		expect(charge.limitCents).toBe(3000)
		expect(charge.freeLimitCents).toBe(3300)
	})

	test("landing exactly on the tier limit is free", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 1000,
			earlierSpentCents: 0,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.chargedCoins).toBe(0)
	})

	test("landing exactly on the margin is free", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 1300,
			earlierSpentCents: 0,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.chargedCoins).toBe(0)
		expect(charge.excessCents).toBe(0)
	})

	test("one cent past the margin charges one coin", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 1301,
			earlierSpentCents: 0,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.excessCents).toBe(1)
		expect(charge.chargedCoins).toBe(1)
	})

	test("only the excess is charged, rounded up to whole coins", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 1550,
			earlierSpentCents: 0,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.excessCents).toBe(250)
		expect(charge.chargedCoins).toBe(3)
	})

	test("a card already past the margin is charged for the new money only, not the earlier excess again", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 400,
			earlierSpentCents: 0,
			grantedCents: 5000,
			tierGrantUsd: 30,
		})
		expect(charge.excessCents).toBe(400)
		expect(charge.chargedCoins).toBe(4)
	})

	test("a $10 card on Tier 1 tops up free to $33", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 2300,
			earlierSpentCents: 0,
			grantedCents: 1000,
			tierGrantUsd: 30,
		})
		expect(charge.chargedCoins).toBe(0)
		const past = grantCardTopUpCharge({ amountCents: 2400, earlierSpentCents: 0, grantedCents: 1000, tierGrantUsd: 30 })
		expect(past.excessCents).toBe(100)
		expect(past.chargedCoins).toBe(1)
	})

	test("tier 3 scales the same way", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 500,
			earlierSpentCents: 0,
			grantedCents: 10_000,
			tierGrantUsd: 100,
		})
		expect(charge.limitCents).toBe(10_000)
		expect(charge.freeLimitCents).toBe(10_300)
		expect(charge.excessCents).toBe(200)
		expect(charge.chargedCoins).toBe(2)
	})
})

describe("a project's earlier cards", () => {
	test("what a cancelled card spent uses up the free limit", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 2800,
			earlierSpentCents: 2500,
			grantedCents: 500,
			tierGrantUsd: 30,
		})
		expect(charge.excessCents).toBe(2500)
		expect(charge.chargedCoins).toBe(25)
		expect(charge.grantedAfterCents).toBe(3300)
	})

	test("earlier spend never charges more than the top-up adds", () => {
		const charge = grantCardTopUpCharge({
			amountCents: 400,
			earlierSpentCents: 6000,
			grantedCents: 2000,
			tierGrantUsd: 30,
		})
		expect(charge.excessCents).toBe(400)
		expect(charge.chargedCoins).toBe(4)
	})

	test("spend is summed, and a card with none recorded makes it unknown", () => {
		expect(earlierCardSpendCents([])).toBe(0)
		expect(earlierCardSpendCents([2500, 300])).toBe(2800)
		expect(earlierCardSpendCents([2500, null])).toBeNull()
	})
})

describe("chooseProjectCard", () => {
	test("a project with one issued card tops up that card without a name", () => {
		expect(chooseProjectCard(["card-a"], undefined)).toEqual({ id: "card-a" })
	})

	test("a project with several issued cards needs one named", () => {
		expect(chooseProjectCard(["card-a", "card-b"], undefined)).toEqual({
			ids: ["card-a", "card-b"],
			reason: "unnamed",
		})
		expect(chooseProjectCard(["card-a", "card-b"], "card-b")).toEqual({ id: "card-b" })
	})

	test("a named card that is not one of the project's issued cards is refused", () => {
		expect(chooseProjectCard(["card-a"], "card-z")).toEqual({ ids: ["card-a"], reason: "unknown" })
	})

	test("a project with no issued card has nothing to top up", () => {
		expect(chooseProjectCard([], undefined)).toEqual({ ids: [], reason: "none" })
	})
})
