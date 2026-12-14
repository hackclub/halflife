import { describe, expect, test } from "bun:test"
import { hackatimeCeilingHours, sessionCeilingHours } from "@/lib/hours-rollup"

describe("sessionCeilingHours", () => {
	test("is the claim, or the standing approval when it is higher", () => {
		expect(sessionCeilingHours({ hoursApproved: null, hoursClaimed: 3.5 })).toBe(3.5)
		expect(sessionCeilingHours({ hoursApproved: 4, hoursClaimed: 3.5 })).toBe(4)
		expect(sessionCeilingHours({ hoursApproved: 2, hoursClaimed: 3.5 })).toBe(3.5)
	})

	test("a NaN figure reads as zero rather than poisoning the ceiling", () => {
		// An unguarded NaN ceiling makes `approved > ceiling` false, waving any approval through.
		expect(sessionCeilingHours({ hoursApproved: Number.NaN, hoursClaimed: 3.5 })).toBe(3.5)
		expect(sessionCeilingHours({ hoursApproved: 2, hoursClaimed: Number.NaN })).toBe(2)
	})
})

describe("hackatimeCeilingHours", () => {
	test("is the tracked seconds rounded up to two decimals, or the standing approval", () => {
		expect(hackatimeCeilingHours({ cachedSeconds: 3661, hoursApproved: null })).toBe(1.02)
		expect(hackatimeCeilingHours({ cachedSeconds: 3600, hoursApproved: 2.5 })).toBe(2.5)
		expect(hackatimeCeilingHours({ cachedSeconds: null, hoursApproved: null })).toBe(0)
	})

	test("a NaN figure reads as zero rather than poisoning the ceiling", () => {
		expect(hackatimeCeilingHours({ cachedSeconds: Number.NaN, hoursApproved: 1.5 })).toBe(1.5)
		expect(hackatimeCeilingHours({ cachedSeconds: 3600, hoursApproved: Number.NaN })).toBe(1)
	})
})
