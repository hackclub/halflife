import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { HttpError } from "@/lib/errors"
import { sendGrantCardTopUp } from "@/lib/grant-card-topup"
import { absenceIsSettled, isHcbRefusal } from "@/lib/hcb-reconcile"

const realFetch = globalThis.fetch
const env = { ...process.env }

const topUp = {
	amountCents: 500,
	cardEmail: "maker@example.com",
	grantedAfterCents: 2500,
	grantedCents: 2000,
	grantHashid: "abc",
}

/** HCB answers the top-up with `status`, then shows each of `amounts` in turn, staying on the last. Null is a read it refuses. */
function serve(status: number, amounts: readonly (number | null)[]): { reads: number } {
	const seen = { reads: 0 }
	const fake = (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		if (init?.method === "POST") return Promise.resolve(new Response("no", { status }))
		const amount = amounts[Math.min(seen.reads, amounts.length - 1)] ?? null
		seen.reads += 1
		return Promise.resolve(
			amount === null ? new Response(null, { status: 502 }) : Response.json({ amount_cents: amount }),
		)
	}
	globalThis.fetch = fake
	return seen
}

beforeEach(() => {
	Object.assign(process.env, {
		HCB_ACCESS_TOKEN: "fake",
		HCB_BASE_URL: "http://hcb.invalid",
		HCB_ORG_SLUG: "fake-org",
	})
})

afterEach(() => {
	globalThis.fetch = realFetch
	process.env = { ...env }
})

describe("a top-up whose answer was lost", () => {
	const waits: number[] = []
	const send = () => {
		waits.length = 0
		return sendGrantCardTopUp(topUp, ms => {
			waits.push(ms)
			return Promise.resolve()
		})
	}

	test("one that lands after the first read is not refunded", async () => {
		serve(504, [2000, 2000, 2500])
		expect((await send()).landed).toBe(true)
	})

	test("one still missing after about ten seconds did not land", async () => {
		const seen = serve(504, [2000])
		expect((await send()).landed).toBe(false)
		expect(seen.reads).toBe(4)
		expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(10_000)
	})

	test("one HCB cannot be read for at the end is unknown, even if an earlier read showed nothing", async () => {
		serve(504, [2000, null])
		expect((await send()).landed).toBeNull()
	})

	test("one HCB refused is settled without reading back", async () => {
		const seen = serve(422, [2000])
		expect((await send()).landed).toBe(false)
		expect(seen.reads).toBe(0)
	})
})

const answered = (hcbStatus: number): HttpError => new HttpError("INTERNAL", "HCB", { hcbStatus })

describe("a card create with no answer", () => {
	test("only a 4xx is a refusal", () => {
		expect(isHcbRefusal(answered(422))).toBe(true)
		expect(isHcbRefusal(answered(502))).toBe(false)
		expect(isHcbRefusal(new Error("The operation timed out"))).toBe(false)
	})

	test("a grant missing from the list means nothing until a few minutes have passed", () => {
		const attemptedAt = new Date("2026-12-23T12:00:00Z")
		expect(absenceIsSettled(attemptedAt, new Date("2026-12-23T12:00:30Z"))).toBe(false)
		expect(absenceIsSettled(attemptedAt, new Date("2026-12-23T12:05:00Z"))).toBe(true)
	})
})
