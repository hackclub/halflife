import { describe, expect, test } from "bun:test"
import {
	coinPaidCents,
	type PrizeTopUp,
	prizeTopUpFrom,
	returnablePrizeTopUpCoins,
} from "@/lib/prize-top-up-coins-policy"

const topUp = (overrides: Partial<PrizeTopUp> = {}): PrizeTopUp => ({
	amountCents: 2000,
	cardId: "card",
	chargedCoins: 20,
	fromCents: 5000,
	landed: true,
	...overrides,
})

describe("prizeTopUpFrom", () => {
	const row = { amountCents: 2000, cardId: "card", chargedCoins: 20, fromCents: 5000, note: null }

	test("reads the recorded outcome, and falls back to the note on older rows", () => {
		expect(prizeTopUpFrom({ ...row, landed: false })?.landed).toBe(false)
		expect(prizeTopUpFrom(row)?.landed).toBe(true)
		expect(prizeTopUpFrom({ ...row, note: "HCB could not confirm whether this top-up landed." })?.landed).toBe(false)
	})

	test("a run summary is not a top-up", () => {
		expect(prizeTopUpFrom({ sent: 2, summary: true })).toBeNull()
	})
})

describe("returnablePrizeTopUpCoins", () => {
	test("returns every landed top-up's coins, and nothing for the sweep's own", () => {
		expect(returnablePrizeTopUpCoins([topUp(), topUp({ chargedCoins: 0, fromCents: 7000 })], null)).toBe(20)
		expect(returnablePrizeTopUpCoins([], 5000)).toBe(0)
	})

	test("returns an unconfirmed top-up's coins only when HCB's amount shows it landed", () => {
		const topUps = [topUp(), topUp({ amountCents: 1000, chargedCoins: 10, fromCents: 7000, landed: false })]
		expect(returnablePrizeTopUpCoins(topUps, 8000)).toBe(30)
		for (const granted of [null, 7000, 7500, 9000]) expect(returnablePrizeTopUpCoins(topUps, granted)).toBe(20)
	})
})

describe("coinPaidCents", () => {
	test("counts landed top-ups the buyer paid for", () => {
		expect(coinPaidCents([topUp(), topUp({ landed: false }), topUp({ chargedCoins: 0 })])).toBe(2000)
	})
})
