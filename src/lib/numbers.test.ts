import { describe, expect, test } from "bun:test"
import { fmtHours, fmtHoursMinutes, fmtInt, formatBytes, pctOf, percentile, plural, round1 } from "@/lib/numbers"

describe("round1", () => {
	test("rounds to one decimal place", () => {
		expect(round1(2.05)).toBe(2.1)
		expect(round1(2.04)).toBe(2)
		expect(round1(0)).toBe(0)
	})
})

describe("pctOf", () => {
	test("converts a share to a one-decimal percentage", () => {
		expect(pctOf(1, 2)).toBe(50)
		expect(pctOf(1, 3)).toBe(33.3)
		expect(pctOf(2, 3)).toBe(66.7)
	})

	test("treats an empty whole as zero rather than NaN", () => {
		expect(pctOf(0, 0)).toBe(0)
		expect(pctOf(5, 0)).toBe(0)
	})
})

describe("fmtInt", () => {
	test("groups thousands", () => {
		expect(fmtInt(1234)).toBe("1,234")
		expect(fmtInt(0)).toBe("0")
	})
})

describe("fmtHours", () => {
	test("formats with at most two decimals and an h suffix", () => {
		expect(fmtHours(7.5)).toBe("7.5h")
		expect(fmtHours(9)).toBe("9h")
		expect(fmtHours(9.55)).toBe("9.55h")
		expect(fmtHours(9.555)).toBe("9.56h")
	})
})

describe("fmtHoursMinutes", () => {
	test("formats as hours and minutes", () => {
		expect(fmtHoursMinutes(2.5)).toBe("2h 30m")
		expect(fmtHoursMinutes(2.03)).toBe("2h 2m")
		expect(fmtHoursMinutes(9.55)).toBe("9h 33m")
	})

	test("drops a part that is zero", () => {
		expect(fmtHoursMinutes(2)).toBe("2h")
		expect(fmtHoursMinutes(0.75)).toBe("45m")
		expect(fmtHoursMinutes(0)).toBe("0m")
	})

	test("carries a rounded-up minute into the hour", () => {
		expect(fmtHoursMinutes(2.999)).toBe("3h")
	})
})

describe("formatBytes", () => {
	test("reads bytes, then 1024-based units with one decimal under ten", () => {
		expect(formatBytes(0)).toBe("0 B")
		expect(formatBytes(512)).toBe("512 B")
		expect(formatBytes(1536)).toBe("1.5 KB")
		expect(formatBytes(12 * 1024 * 1024)).toBe("12 MB")
		expect(formatBytes(1024 ** 3)).toBe("1.0 GB")
		expect(formatBytes(1024 ** 4)).toBe("1.0 TB")
	})

	test("guards the impossible inputs", () => {
		expect(formatBytes(-1)).toBe("0 B")
		expect(formatBytes(Number.NaN)).toBe("0 B")
	})
})

describe("plural", () => {
	test("singularises one and groups the count", () => {
		expect(plural(1, "coin")).toBe("1 coin")
		expect(plural(0, "coin")).toBe("0 coins")
		expect(plural(1234, "coin")).toBe("1,234 coins")
	})
})

describe("percentile", () => {
	const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

	test("takes the nearest rank, so ten values do not report their maximum", () => {
		expect(percentile(upTo(10), 90)).toBe(9)
		expect(percentile(upTo(11), 90)).toBe(10)
		expect(percentile(upTo(100), 90)).toBe(90)
	})

	test("reads one value as itself and none as null", () => {
		expect(percentile([7], 90)).toBe(7)
		expect(percentile([], 90)).toBeNull()
	})
})
