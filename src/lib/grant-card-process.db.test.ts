import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PhaseStatus, Theme } from "@/lib/enums"
import { reconcileGrantCard } from "@/lib/grant-card-actions"
import { processCardGrantBatch } from "@/lib/grant-card-process"
import { ABANDONED_CARD_ATTEMPT_MS } from "@/lib/grant-card-state"
import { CREATE_SETTLE_MS } from "@/lib/hcb-reconcile"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

/**
 * Runs only against a throwaway `*_e2e` database, with HCB's answers served by a stand-in fetch.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_process_e2e bun --conditions=react-server test src/lib/grant-card-process.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `process-${suffix}@example.com`
const userId = `process-user-${suffix}`
const themeProjectId = `process-project-${suffix}`
const purpose = "Half Life parts – Slow create"

const listed: object[] = []

/** HCB times out on every create, and lists whatever `listed` holds. */
const fake = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
	Promise.resolve(init?.method === "POST" ? new Response(null, { status: 504 }) : Response.json(listed))

describe.skipIf(!scratch)("a create HCB is slow to answer", () => {
	const env = { ...process.env }
	const realFetch = globalThis.fetch
	const admin = { email: null, id: userId }
	let batchId = ""
	let cardId = ""

	const status = async (): Promise<HcbGrantCardStatus | undefined> =>
		(await db.orm.public.HcbGrantCard.whereUnique({ id: cardId }).select("status").first())?.status

	beforeAll(async () => {
		Object.assign(process.env, {
			HCB_ACCESS_TOKEN: "fake",
			HCB_BASE_URL: "http://hcb.invalid",
			HCB_ORG_SLUG: "fake-org",
			SKIP_YSWS_VERIFICATION_CHECK: "true",
		})
		globalThis.fetch = fake

		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: themeProjectId,
			theme: Theme.PCB,
			tier: 1,
			title: "Slow create",
			userId,
		})
		await db.orm.public.BomItem.create({ name: "Part", quantity: 1, themeProjectId, unitCostUsd: 20 })
		batchId = (
			await db.orm.public.HcbGrantCardBatch.create({
				fingerprint: suffix,
				status: HcbGrantCardBatchStatus.PROCESSING,
				totalCents: 2000,
			})
		).id
		cardId = (
			await db.orm.public.HcbGrantCard.create({
				amountCents: 2000,
				batchId,
				email,
				purpose,
				status: HcbGrantCardStatus.PENDING,
				themeProjectId,
				userId,
			})
		).id
	})

	afterAll(async () => {
		process.env = env
		globalThis.fetch = realFetch
		await db.orm.public.ThemeProject.where({ id: themeProjectId }).deleteFirst()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("stays claimed while the grant could still land, and is found when it does", async () => {
		const { outcomes } = await processCardGrantBatch({ admin, batchId })
		expect(outcomes.map(o => o.status)).toEqual([HcbGrantCardStatus.AMBIGUOUS])
		expect((await reconcileGrantCard(cardId, admin)).status).toBe(HcbGrantCardStatus.AMBIGUOUS)

		const early = formatDbTimestamp(new Date(Date.now() - CREATE_SETTLE_MS))
		await db.orm.public.HcbGrantCard.where({ id: cardId }).updateFirst({ claimedAt: early })
		expect((await reconcileGrantCard(cardId, admin)).status).toBe(HcbGrantCardStatus.FAILED)

		listed.push({
			amount_cents: 2000,
			created_at: new Date().toISOString(),
			email,
			id: `cdg_slow${suffix}`,
			purpose,
			status: "active",
		})
		await reconcileGrantCard(cardId, admin)
		expect(await status()).toBe(HcbGrantCardStatus.ISSUED)
	})

	test("is recorded at once when HCB already lists the grant, on a first or an abandoned attempt", async () => {
		const abandoned = formatDbTimestamp(new Date(Date.now() - 2 * ABANDONED_CARD_ATTEMPT_MS))
		for (const claimedAt of [null, abandoned]) {
			await db.orm.public.HcbGrantCard.where({ id: cardId }).updateFirst({
				claimedAt,
				hcbCardGrantId: null,
				status: HcbGrantCardStatus.PENDING,
			})
			const { outcomes } = await processCardGrantBatch({ admin, batchId })
			expect(outcomes.map(o => [o.status, o.hcbCardGrantId])).toEqual([
				[HcbGrantCardStatus.ISSUED, `cdg_slow${suffix}`],
			])
		}
	})
})
