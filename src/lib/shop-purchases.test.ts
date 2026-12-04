import { describe, expect, test } from "bun:test"
import { costPairIsValid, purchaseDayToDbTimestamp } from "@/lib/shop-purchases"

describe("purchaseDayToDbTimestamp", () => {
	test("a day is midnight UTC in the database's timestamp form", () => {
		expect(purchaseDayToDbTimestamp("2026-12-04")).toBe("2026-12-04 00:00:00.000")
	})

	test("a day that doesn't exist is refused rather than rolled over", () => {
		expect(purchaseDayToDbTimestamp("2026-02-31")).toBeNull()
		expect(purchaseDayToDbTimestamp("2026-13-01")).toBeNull()
	})

	test("anything but YYYY-MM-DD is refused", () => {
		expect(purchaseDayToDbTimestamp("04/12/2026")).toBeNull()
		expect(purchaseDayToDbTimestamp("2026-12-04T10:00")).toBeNull()
	})
})

describe("costPairIsValid", () => {
	test("an amount and its currency come together, or neither is set", () => {
		expect(costPairIsValid(1297, "EUR")).toBe(true)
		expect(costPairIsValid(null, null)).toBe(true)
		expect(costPairIsValid(1297, null)).toBe(false)
		expect(costPairIsValid(null, "EUR")).toBe(false)
	})
})
