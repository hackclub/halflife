import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PhaseStatus, Theme } from "@/lib/enums"
import { previewGrantCardTopUp } from "@/lib/grant-card-topup"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database, with HCB's answers served by a stand-in fetch.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_topup_e2e bun --conditions=react-server test src/lib/grant-card-topup.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `topup-${suffix}@example.com`
const userId = `topup-user-${suffix}`
const themeProjectId = `topup-project-${suffix}`

/** What HCB shows for the live grant. */
let amountCents = 500
let disbursements: object[] = []

describe.skipIf(!scratch)("pricing a top-up on a reissued card", () => {
	const env = { ...process.env }
	const realFetch = globalThis.fetch
	let cancelledId = ""
	let liveId = ""

	beforeAll(async () => {
		Object.assign(process.env, {
			HCB_ACCESS_TOKEN: "fake",
			HCB_BASE_URL: "http://hcb.invalid",
			HCB_ORG_SLUG: "fake-org",
			SKIP_YSWS_VERIFICATION_CHECK: "true",
		})
		const fake = (): Promise<Response> =>
			Promise.resolve(
				Response.json({
					amount_cents: amountCents,
					disbursements,
					email,
					id: "cdg_live",
					users: [{ id: "usr_RKt626g" }],
				}),
			)
		globalThis.fetch = fake

		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: themeProjectId,
			theme: Theme.PCB,
			tier: 1,
			title: "Top-up test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 3500,
		})
		const card = (cents: number, status: HcbGrantCardStatus, spentCents: number | null) =>
			db.orm.public.HcbGrantCard.create({
				amountCents: cents,
				batchId: batch.id,
				email,
				hcbCardGrantId: `cdg_${status}${suffix}`,
				spentCents,
				status,
				themeProjectId,
				userId,
			})
		cancelledId = (await card(3000, HcbGrantCardStatus.CANCELED, 2500)).id
		liveId = (await card(500, HcbGrantCardStatus.ISSUED, null)).id
	})

	afterAll(async () => {
		process.env = env
		globalThis.fetch = realFetch
		await db.orm.public.ThemeProject.where({ id: themeProjectId }).deleteFirst()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("the cancelled card's spend uses up the free limit", async () => {
		const preview = await previewGrantCardTopUp(liveId, 2800)
		expect(preview.earlierSpentCents).toBe(2500)
		expect(preview.chargedCoins).toBe(25)
		expect((await previewGrantCardTopUp(liveId, 300)).chargedCoins).toBe(0)
	})

	test("money Printing Legion withdrew uses up the free limit too", async () => {
		// $5 was given, and $4 of it paid out, which HCB takes off the amount it shows.
		amountCents = 100
		disbursements = [{ amount_cents: -400, memo: "Withdrawal from grant to Maker", sender: { id: "usr_RKt626g" } }]
		expect(await previewGrantCardTopUp(liveId, 2800)).toMatchObject({ chargedCoins: 25, paidOutCents: 400 })
	})

	test("a cancelled card with no recorded spend refuses the top-up", async () => {
		await db.orm.public.HcbGrantCard.where({ id: cancelledId }).updateFirst({ spentCents: null })
		await expect(previewGrantCardTopUp(liveId, 100)).rejects.toThrow("no recorded spend")
	})
})
