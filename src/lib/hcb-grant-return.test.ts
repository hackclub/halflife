import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { HcbCardGrantSummary } from "@/lib/hcb"
import { EMPTY_CANCEL_STATUS } from "@/lib/hcb-disbursements"
import { readGrantReturn } from "@/lib/hcb-grant-returns"

const realFetch = globalThis.fetch
const env = { ...process.env }

const grant: HcbCardGrantSummary = {
	allowedMerchants: null,
	amountCents: 3000,
	cardId: "crd_1",
	createdAt: "2026-11-10T00:00:00Z",
	email: "maker@example.com",
	id: "cdg_1",
	merchantLock: null,
	oneTimeUse: null,
	ownerId: "usr_maker",
	purpose: "Half Life parts – Lamp",
	status: "canceled",
}

/** HCB shows a grant with only its funding disbursement, and this balance. */
function serveBalance(balanceCents: number | null): void {
	const body = {
		amount_cents: 3000,
		balance_cents: balanceCents,
		disbursements: [{ amount_cents: 3000, created_at: "2026-11-10T00:00:00Z", memo: "Grant to Maker" }],
	}
	const fake = (_input: string | URL | Request): Promise<Response> => Promise.resolve(Response.json(body))
	globalThis.fetch = fake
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

describe("readGrantReturn on a cancelled grant with no return", () => {
	test("a card spent to nothing was paid, with nothing coming back", async () => {
		serveBalance(0)
		expect(await readGrantReturn(grant)).toMatchObject({ hcbStatus: EMPTY_CANCEL_STATUS, returnedCents: 0 })
	})

	test("a balance HCB still holds, or does not report, is no evidence", async () => {
		serveBalance(500)
		expect(await readGrantReturn(grant)).toBeNull()
		serveBalance(null)
		expect(await readGrantReturn(grant)).toBeNull()
	})

	test("a card that was never activated is not read as spent", async () => {
		serveBalance(0)
		expect(await readGrantReturn({ ...grant, cardId: null })).toBeNull()
	})
})
