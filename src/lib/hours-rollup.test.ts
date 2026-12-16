import { describe, expect, test } from "bun:test"
import { hackatimeCeilingHours, rollUpHours, sessionCeilingHours } from "@/lib/hours-rollup"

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

describe("rollUpHours pair overlap", () => {
	const seconds = 7200
	const link = {
		cachedPairOverlap: { from: 100, seconds: 3600, to: 200 },
		cachedSeconds: seconds,
		hackatimeProject: "firmware",
		hoursApproved: null,
	}

	test("takes the shared stretch off a BUILD link's tracked seconds", () => {
		const result = rollUpHours([], [link], null)
		expect(result.hackatimeHours).toBe(1)
		expect(result.hackatimePairOverlapSeconds).toBe(3600)
		expect(result.hackatimePairOverlapUnknown).toBe(false)
	})

	test("caps the pair subtraction at what is there", () => {
		const result = rollUpHours([], [{ ...link, cachedPairOverlap: { from: 0, seconds: 99_999, to: 9 } }], null)
		expect(result.hackatimeHours).toBe(0)
		expect(result.hackatimePairOverlapSeconds).toBe(seconds)
	})

	test("a reviewer override is untouched, pair and all", () => {
		const result = rollUpHours([], [{ ...link, hoursApproved: 5 }], null)
		expect(result.hackatimeHours).toBe(5)
		expect(result.hackatimePairOverlapSeconds).toBe(0)
	})

	test("an unparsable pair measurement is unknown, not a subtraction", () => {
		const result = rollUpHours([], [{ ...link, cachedPairOverlap: { seconds: "3600" } }], null)
		expect(result.hackatimeHours).toBe(2)
		expect(result.hackatimePairOverlapUnknown).toBe(true)
	})

	test("no pair measurement is no subtraction and not unknown", () => {
		const result = rollUpHours([], [{ ...link, cachedPairOverlap: null }], null)
		expect(result.hackatimeHours).toBe(2)
		expect(result.hackatimePairOverlapUnknown).toBe(false)
	})

	test("the Lapse subtraction caps at what the pair left", () => {
		const measured = {
			...link,
			cachedOverlap: { windows: [{ end: 100, seconds: 1800, start: 0 }] },
		}
		const recordings = {
			undated: [],
			unwindowed: false,
			windows: [{ hackatimeProject: "firmware", window: { end: 100, start: 0 } }],
		}
		const result = rollUpHours([], [measured], null, recordings)
		// 7200 tracked − 3600 shared − 1800 the recording covers of the remainder.
		expect(result.hackatimeHours).toBe(0.5)
		expect(result.hackatimePairOverlapSeconds).toBe(3600)
		expect(result.hackatimeOverlapSeconds).toBe(1800)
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
