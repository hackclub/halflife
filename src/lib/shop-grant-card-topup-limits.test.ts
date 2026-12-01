import { describe, expect, test } from "bun:test"
import { parseRunLimit } from "@/lib/shop-grant-card-topup-limits"

describe("parseRunLimit", () => {
	test("the cap when no limit is given", () => {
		expect(parseRunLimit(null, 10)).toBe(10)
	})

	test("any whole number up to the cap, including zero", () => {
		expect(parseRunLimit("3", 10)).toBe(3)
		expect(parseRunLimit("0", 10)).toBe(0)
		expect(parseRunLimit("10", 10)).toBe(10)
	})

	test("refuses anything above the cap, negative, fractional or not a number", () => {
		for (const raw of ["11", "-1", "2.5", "", "three", "1e2"]) expect(parseRunLimit(raw, 10)).toBeNull()
	})
})
