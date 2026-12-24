import { describe, expect, test } from "bun:test"
import { HcbGrantCardStatus } from "@/lib/enums"
import { type ReissuedCard, spentWithReissues, topUpReturnCoins } from "@/lib/grant-return-topups"

// A $20 card on tier 1 topped up to $40 charged its maker 7 coins.
describe("top-up coins on a returned card", () => {
	test("an unused card gives all of them back", () => expect(topUpReturnCoins(7, 4000, 0)).toBe(7))
	test("a nearly spent card gives one per dollar left", () => expect(topUpReturnCoins(7, 4000, 3500)).toBe(5))
	test("a spent card gives none", () => expect(topUpReturnCoins(7, 4000, 4100)).toBe(0))
	test("a top-up that charged nothing gives nothing", () => expect(topUpReturnCoins(0, 3000, 0)).toBe(0))
})

const reissue = (overrides: Partial<ReissuedCard> = {}): Map<string, ReissuedCard> =>
	new Map([
		[
			"old",
			{
				amountCents: 2000,
				hcbStatus: "active",
				id: "new",
				spentCents: null,
				status: HcbGrantCardStatus.ISSUED,
				...overrides,
			},
		],
	])

// A $50 card spent to $45 and returned, then refunded $20, so its own spend is now $25.
describe("a returned card's spend with its refund followed", () => {
	const card = { id: "old", spentCents: 2500 }
	test("a refund still owed as a card counts as spent", () =>
		expect(spentWithReissues(card, new Map(), new Map([["old", 2000]]))).toBe(4500))
	test("a refund sent as a card counts as spent", () =>
		expect(spentWithReissues(card, reissue(), new Map())).toBe(4500))
	test("a new card returned by its maker counts what it spent", () => {
		const returned = reissue({
			hcbStatus: "canceled by maker",
			spentCents: 300,
			status: HcbGrantCardStatus.RETURNED,
		})
		expect(spentWithReissues(card, returned, new Map())).toBe(2800)
	})
	test("a new card converted to a reimbursement counts in full", () => {
		const converted = reissue({ hcbStatus: "canceled", spentCents: 300, status: HcbGrantCardStatus.RETURNED })
		expect(spentWithReissues(card, converted, new Map())).toBe(4500)
	})
	test("a card with no refund keeps its own spend", () =>
		expect(spentWithReissues(card, new Map(), new Map())).toBe(2500))
})
