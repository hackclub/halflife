import { describe, expect, test } from "bun:test"
import { programSettingsSchema } from "@/lib/schemas/admin"

const parse = (designSubmissionsLastDay: unknown) => programSettingsSchema.safeParse({ designSubmissionsLastDay })

describe("programSettingsSchema designSubmissionsLastDay", () => {
	test("accepts a calendar day, and null to remove the deadline", () => {
		expect(parse("2026-12-20").success).toBe(true)
		expect(parse(null).success).toBe(true)
	})

	test("refuses a day that does not exist rather than rolling it into the next month", () => {
		expect(parse("2026-02-30").success).toBe(false)
		expect(parse("2026-13-01").success).toBe(false)
	})

	test("refuses anything that is not a YYYY-MM-DD day", () => {
		expect(parse("20 December 2026").success).toBe(false)
		expect(parse("2026-12-20T23:59").success).toBe(false)
		expect(parse("").success).toBe(false)
	})
})
