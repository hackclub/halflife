import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendLedgerEntry, CoinBucket, getBalances } from "@/lib/currency"
import {
	AuditAction,
	HcbGrantCardBatchStatus,
	HcbGrantCardStatus,
	LedgerKind,
	PhaseStatus,
	ShopDeliveryPreference,
	ShopOrderStatus,
	Theme,
} from "@/lib/enums"
import { cancelGrantCard } from "@/lib/grant-card-actions"
import { topUpGrantCard } from "@/lib/grant-card-topup"
import { settleOpenTopUp } from "@/lib/open-top-up-settle"
import db from "@/lib/prisma8"
import { topUpPrizeCard } from "@/lib/prize-card-topup"
import { loadPrizeTopUps } from "@/lib/prize-top-up-coins"
import { formatDbTimestamp } from "@/lib/time"
import { getUserGrantCards } from "@/lib/user-grant-cards"

/** Runs only against a throwaway, migrated `*_e2e` database, with HCB answered by a stand-in fetch. */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = crypto.randomUUID().slice(0, 8)
const email = `open-topup-${suffix}@example.com`
const userId = `open-topup-${suffix}`
const itemId = `open-topup-item-${suffix}`
const admin = { email: null, id: `open-topup-admin-${suffix}` }
const realFetch = globalThis.fetch
const realEnv = { ...process.env }

const hcb = { amountCents: 0, sent: 0, unclear: false }

/** The request stops for good once HCB has been asked, as if the server had died: HCB answers, and nothing after that is written. */
async function interrupted(run: () => Promise<unknown>): Promise<string> {
	const stop = new Error("the server died")
	const { transaction } = db
	const answering = globalThis.fetch
	const dying = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const answer = await answering(input, init)
		if (init?.method === "POST") db.transaction = () => Promise.reject(stop)
		return answer
	}
	globalThis.fetch = dying
	try {
		return String(await run().catch(String))
	} finally {
		db.transaction = transaction
		globalThis.fetch = answering
	}
}

const age = (cardId: string) =>
	db.orm.public.GrantCardOpenTopUp.where({ cardId }).updateFirst({
		startedAt: formatDbTimestamp(new Date(Date.now() - 11 * 60_000)),
	})

async function designCard(theme: Theme): Promise<string> {
	const project = await db.orm.public.ThemeProject.create({
		designStatus: PhaseStatus.approved,
		grantUsd: 30,
		theme,
		tier: 1,
		title: "Open top-up",
		userId,
	})
	const batch = await db.orm.public.HcbGrantCardBatch.create({
		fingerprint: crypto.randomUUID(),
		status: HcbGrantCardBatchStatus.COMPLETED,
		totalCents: 3000,
	})
	const card = await db.orm.public.HcbGrantCard.create({
		amountCents: 3000,
		batchId: batch.id,
		email,
		hcbCardGrantId: `cdg_${project.id}`,
		status: HcbGrantCardStatus.ISSUED,
		themeProjectId: project.id,
		userId,
	})
	return card.id
}

describe.skipIf(!scratch)("an unsettled top-up", () => {
	beforeEach(async () => {
		Object.assign(process.env, {
			HCB_ACCESS_TOKEN: "fake",
			HCB_BASE_URL: "http://hcb.invalid",
			HCB_ORG_SLUG: "test",
			SKIP_YSWS_VERIFICATION_CHECK: "true",
		})
		Object.assign(hcb, { amountCents: 3000, sent: 0, unclear: false })
		const answering = (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			if (init?.method === "POST") {
				hcb.sent++
				// The answer is lost, and the amount read back is neither what it was nor what was sent for.
				if (hcb.unclear) {
					hcb.amountCents += 700
					return Promise.reject(new Error("socket closed"))
				}
				hcb.amountCents += 2000
			}
			return Promise.resolve(
				Response.json({
					amount_cents: hcb.amountCents,
					disbursements: [],
					email,
					id: "cdg_x",
					user: { email, id: "usr_1" },
					users: [],
				}),
			)
		}
		globalThis.fetch = answering
		if (!(await db.orm.public.User.whereUnique({ id: userId }).select("id").first()))
			await db.orm.public.User.create({ email, id: userId })
		await db.transaction(async tx => {
			const kind = LedgerKind.ADMIN_ADJUSTMENT
			await appendLedgerEntry(tx, { amount: 5, kind, note: "seed", userId })
			await appendLedgerEntry(tx, { amount: 50, bucket: CoinBucket.BANKED, kind, note: "seed", userId })
		})
	})

	afterEach(() => {
		globalThis.fetch = realFetch
		process.env = { ...realEnv }
	})

	afterAll(async () => {
		await db.orm.public.AuditLog.where({ actorId: admin.id }).deleteAndCount()
		await db.orm.public.LedgerEntry.where({ userId }).deleteAndCount()
		const orders = await db.orm.public.ShopOrder.where({ userId }).select("id").all()
		for (const { id } of orders) await db.orm.public.HcbShopGrantCard.where({ shopOrderId: id }).deleteAndCount()
		await db.orm.public.ShopOrder.where({ userId }).deleteAndCount()
		await db.orm.public.ShopItem.where({ id: itemId }).deleteAndCount()
		await db.orm.public.ThemeProject.where({ userId }).deleteAndCount()
		await db.orm.public.User.where({ id: userId }).deleteAndCount()
	})

	test("blocks the card, and a design card's coins go back to their pots when it did not land", async () => {
		const id = await designCard(Theme.PCB)
		const before = await getBalances(db, userId)
		expect(await interrupted(() => topUpGrantCard(id, 2000, admin))).toContain("the server died")
		expect((await getBalances(db, userId)).total).toBe(before.total - 17)

		await expect(topUpGrantCard(id, 2000, admin)).rejects.toThrow("no recorded outcome")
		await expect(cancelGrantCard(id, admin)).rejects.toThrow("no recorded outcome")
		expect(hcb.sent).toBe(1)
		const shown = (await getUserGrantCards(userId)).project.find(card => card.id === id)
		expect(shown?.unsettledTopUp).toMatchObject({ amountCents: 2000, chargedCoins: 17, fromCents: 3000 })

		await expect(settleOpenTopUp(id, false, admin)).rejects.toThrow("could still land")
		await expect(settleOpenTopUp(id, true, { email, id: userId })).rejects.toThrow("your own")
		await age(id)
		expect(await settleOpenTopUp(id, false, admin)).toEqual({ landed: false, refundedCoins: 17 })
		expect(await getBalances(db, userId)).toEqual(before)
		await expect(settleOpenTopUp(id, false, admin)).rejects.toThrow("no unsettled")

		hcb.amountCents = 3000
		await topUpGrantCard(id, 2000, admin)
		expect((await getBalances(db, userId)).total).toBe(before.total - 17)
		expect(await db.orm.public.GrantCardOpenTopUp.where({ cardId: id }).all()).toEqual([])
	})

	test("one HCB cannot confirm blocks its card too, with no audit row until it is settled", async () => {
		const id = await designCard(Theme.SYNTH)
		const before = await getBalances(db, userId)
		hcb.unclear = true
		await expect(topUpGrantCard(id, 2000, admin)).rejects.toThrow("could not confirm")
		await expect(topUpGrantCard(id, 2000, admin)).rejects.toThrow("no recorded outcome")
		expect(hcb.sent).toBe(1)
		expect((await getBalances(db, userId)).total).toBe(before.total - 17)
		const audits = () =>
			db.orm.public.AuditLog.where({ action: AuditAction.ADMIN_TOP_UP_GRANT_CARD, actorId: admin.id }).all()
		const written = (await audits()).length
		await age(id)
		await settleOpenTopUp(id, false, admin)
		expect(await getBalances(db, userId)).toEqual(before)
		expect(await audits()).toHaveLength(written + 1)
		// The send waits about ten seconds for HCB to settle before calling it unknown.
	}, 30_000)

	test("a free one blocks its card too", async () => {
		const id = await designCard(Theme.CAD)
		expect(await interrupted(() => topUpGrantCard(id, 100, admin))).toContain("the server died")
		await expect(topUpGrantCard(id, 100, admin)).rejects.toThrow("no recorded outcome")
		expect(hcb.sent).toBe(1)
	})

	test("one that landed on a prize card is recorded with the coins it took", async () => {
		await db.orm.public.ShopItem.create({ description: "An item", id: itemId, name: "Item", priceCredits: 30 })
		const order = await db.orm.public.ShopOrder.create({
			deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
			itemNameSnapshot: "Item",
			quantity: 1,
			shopItemId: itemId,
			status: ShopOrderStatus.FULFILLED,
			totalCredits: 30,
			unitCredits: 30,
			userId,
		})
		const { id } = await db.orm.public.HcbShopGrantCard.create({
			amountCents: 3000,
			email,
			hcbCardGrantId: `cdg_${order.id}`,
			shopOrderId: order.id,
			status: HcbGrantCardStatus.ISSUED,
		})
		const { total } = await getBalances(db, userId)
		expect(await interrupted(() => topUpPrizeCard({ cardId: id }, 2000, admin))).toContain("the server died")
		await expect(topUpPrizeCard({ cardId: id }, 2000, admin)).rejects.toThrow("no recorded outcome")
		expect(await settleOpenTopUp(id, true, admin)).toEqual({ landed: true, refundedCoins: 0 })
		expect((await getBalances(db, userId)).total).toBe(total - 20)
		expect((await loadPrizeTopUps(db, [order.id])).get(id)).toEqual([
			{ amountCents: 2000, cardId: id, chargedCoins: 20, fromCents: 3000, landed: true },
		])
		const audits = await db.orm.public.AuditLog.where({
			action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
			targetId: order.id,
		}).all()
		expect(audits).toHaveLength(1)
	})
})
