import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { readSpendBeforeCancel, rereadSpendAfterCancel } from "@/lib/hcb-cancel-spend"

const realFetch = globalThis.fetch
const realEnv = { ...process.env }
/** The withdrawals and top-ups HCB lists on the grant. */
let disbursements: unknown = []

/** Answers HCB's grant and card reads the way a cancelled grant does: the balance is empty and the amount is unchanged. */
function serveGrant(grant: { balanceCents: number; cardId: string | null }, card: Response | null): void {
	const answer = (url: string): Response => {
		if (url.includes("/cards/")) return card ?? new Response(null, { status: 500 })
		if (url.includes("/organizations/")) return Response.json({ users: [{ id: "usr_staff" }, { id: "usr_RKt626g" }] })
		if (url.includes("disbursements")) return Response.json({ disbursements })
		return Response.json({ amount_cents: 3000, balance_cents: grant.balanceCents, card_id: grant.cardId })
	}
	const fake = (input: string | URL | Request): Promise<Response> =>
		Promise.resolve(answer(input instanceof Request ? input.url : input.toString()))
	globalThis.fetch = fake
}

const withdrawal = (id: string, cents: number) => ({
	amount_cents: -cents,
	memo: "Withdrawal from grant to Maker",
	sender: { id },
})

beforeEach(() => {
	disbursements = []
	Object.assign(process.env, {
		HCB_ACCESS_TOKEN: "fake",
		HCB_BASE_URL: "http://hcb.invalid",
		HCB_ORG_SLUG: "fake-org",
	})
})

afterEach(() => {
	globalThis.fetch = realFetch
	process.env = { ...realEnv }
})

describe("the spend recorded for a cancelled card", () => {
	test("a card that was never activated spent nothing, before and after the cancel", async () => {
		serveGrant({ balanceCents: 3000, cardId: null }, null)
		expect(await readSpendBeforeCancel(null, "cdg_x")).toBe(0)
		serveGrant({ balanceCents: 0, cardId: null }, null)
		expect(await rereadSpendAfterCancel("cdg_x", 0)).toBe(0)
	})

	test("a card HCB cannot read after the cancel keeps the figure from before it", async () => {
		serveGrant({ balanceCents: 0, cardId: "crd_x" }, null)
		expect(await rereadSpendAfterCancel("cdg_x", 1200)).toBe(1200)
	})

	test("spend that landed during the cancel is still counted", async () => {
		serveGrant({ balanceCents: 0, cardId: "crd_x" }, Response.json({ total_spent_cents: 1700 }))
		expect(await rereadSpendAfterCancel("cdg_x", 1200)).toBe(1700)
	})

	test("money Printing Legion withdrew was spent, and money staff took back was not", async () => {
		disbursements = [withdrawal("usr_RKt626g", 1549), withdrawal("usr_staff", 500)]
		serveGrant({ balanceCents: 0, cardId: "crd_x" }, Response.json({ total_spent_cents: 200 }))
		expect(await readSpendBeforeCancel(null, "cdg_x")).toBe(1749)
		serveGrant({ balanceCents: 0, cardId: "crd_x" }, Response.json({ total_spent_cents: 200 }))
		expect(await rereadSpendAfterCancel("cdg_x", 200)).toBe(1749)
	})

	test("a grant whose withdrawals cannot be read is not cancelled blind", async () => {
		disbursements = null
		serveGrant({ balanceCents: 0, cardId: "crd_x" }, Response.json({ total_spent_cents: 0 }))
		expect(await readSpendBeforeCancel(null, "cdg_x").catch(String)).toContain("could not list")
	})
})
