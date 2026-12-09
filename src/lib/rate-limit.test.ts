import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { rateLimited } from "@/lib/rate-limit"

let now = 1_700_000_000_000
let restoreNow: () => void = () => {}

beforeEach(() => {
	now = 1_700_000_000_000
	const spy = spyOn(Date, "now").mockImplementation(() => now)
	restoreNow = () => spy.mockRestore()
})

afterEach(() => {
	restoreNow()
})

describe("rateLimited", () => {
	test("allows up to the budget, then refuses", () => {
		expect(rateLimited("budget", { max: 3, windowMs: 60_000 })).toBe(false)
		expect(rateLimited("budget", { max: 3, windowMs: 60_000 })).toBe(false)
		expect(rateLimited("budget", { max: 3, windowMs: 60_000 })).toBe(false)
		expect(rateLimited("budget", { max: 3, windowMs: 60_000 })).toBe(true)
	})

	test("defaults to ten hits a minute", () => {
		for (let i = 0; i < 10; i++) expect(rateLimited("defaults")).toBe(false)
		expect(rateLimited("defaults")).toBe(true)
	})

	test("a hit stops counting once the window has passed", () => {
		expect(rateLimited("window", { max: 1, windowMs: 1000 })).toBe(false)
		now += 999
		expect(rateLimited("window", { max: 1, windowMs: 1000 })).toBe(true)
		now += 1
		expect(rateLimited("window", { max: 1, windowMs: 1000 })).toBe(false)
	})

	test("keys have budgets of their own", () => {
		expect(rateLimited("key-a", { max: 1, windowMs: 60_000 })).toBe(false)
		expect(rateLimited("key-a", { max: 1, windowMs: 60_000 })).toBe(true)
		expect(rateLimited("key-b", { max: 1, windowMs: 60_000 })).toBe(false)
	})

	test("a refused hit does not extend the block by default", () => {
		expect(rateLimited("plain", { max: 1, windowMs: 1000 })).toBe(false)
		now += 900
		expect(rateLimited("plain", { max: 1, windowMs: 1000 })).toBe(true)
		now += 100
		expect(rateLimited("plain", { max: 1, windowMs: 1000 })).toBe(false)
	})

	test("countThrottled records refused hits, so hammering stays blocked", () => {
		const opts = { countThrottled: true, max: 1, windowMs: 1000 }
		expect(rateLimited("hammer", opts)).toBe(false)
		now += 900
		expect(rateLimited("hammer", opts)).toBe(true)
		now += 100
		// The refused hit at +900 is still inside the window, so the caller is still over budget a full window after their last allowed hit.
		expect(rateLimited("hammer", opts)).toBe(true)
		now += 1000
		expect(rateLimited("hammer", opts)).toBe(false)
	})

	test("the longest-untouched bucket is evicted past the key cap, the touched caller keeps theirs", () => {
		// The victim spends its whole budget well before every other bucket in this file was touched, so it is the strict eviction candidate.
		now -= 60_000
		expect(rateLimited("evict-victim", { max: 1, windowMs: 120_000 })).toBe(false)
		// ...then ten thousand other callers arrive, pushing the map past its cap.
		now += 60_000
		for (let i = 0; i < 10_000; i++) rateLimited(`filler-${i}`, { max: 1, windowMs: 120_000 })
		// Still inside the victim's window: only a forgotten bucket lets it through again.
		expect(rateLimited("evict-victim", { max: 1, windowMs: 120_000 })).toBe(false)
	})
})
