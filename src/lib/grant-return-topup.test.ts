import { describe, expect, test } from "bun:test"
import { topUpReturnCoins } from "@/lib/grant-return-coins"

// A $20 card on tier 1 topped up to $40 charged its maker 7 coins.
describe("top-up coins on a returned card", () => {
	test("an unused card gives all of them back", () => expect(topUpReturnCoins(7, 4000, 0)).toBe(7))
	test("a nearly spent card gives one per dollar left", () => expect(topUpReturnCoins(7, 4000, 3500)).toBe(5))
	test("a spent card gives none", () => expect(topUpReturnCoins(7, 4000, 4100)).toBe(0))
	test("a top-up that charged nothing gives nothing", () => expect(topUpReturnCoins(0, 3000, 0)).toBe(0))
})
