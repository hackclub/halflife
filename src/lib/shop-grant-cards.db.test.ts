import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { strict as assert } from "node:assert/strict"
import { appendLedgerEntry, CoinBucket, getBalances } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind, ShopDeliveryPreference, ShopOrderStatus } from "@/lib/enums"
import { MAKER_RETURN_STATUS } from "@/lib/hcb-disbursements"
import { withCardTopUpLock } from "@/lib/locks"
import db from "@/lib/prisma8"
import { topUpPrizeCard } from "@/lib/prize-card-topup"
import { syncPrizeTopUpReturns } from "@/lib/prize-top-up-coins"
import { runShopGrantCardTopUps } from "@/lib/shop-grant-card-topup"
import { cancelShopGrantCard, issueShopGrantCard, reconcileShopGrantCard } from "@/lib/shop-grant-cards"
import { formatDbTimestamp } from "@/lib/time"
import { isRecordObject } from "@/lib/unknown"

/**
 * Runs only against a throwaway `*_e2e` database, with HCB answered by a stand-in `fetch`.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_shop_e2e bun --conditions=react-server test src/lib/shop-grant-cards.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `shop-cards-${suffix}@example.com`
const userId = `shop-cards-user-${suffix}`
const itemId = `shop-cards-item-${suffix}`
const admin = { email: "staff@example.com", id: `shop-cards-staff-${suffix}` }

const realFetch = globalThis.fetch
const realEnv = { ...process.env }

/** What the stand-in HCB holds for the one grant a test uses. */
const hcb = {
	amountCents: 0,
	id: "",
	issuedCents: 0,
	/** HCB answers, but not with the grant's disbursements. */
	movementsHidden: false,
	spentCents: 0,
	topUpCents: 0,
	topUpFails: false,
	topUpTried: false,
	withdrawnBy: "usr_RKt626g",
	withdrawnCents: 0,
}

const movement = (amount_cents: number, memo: string) => ({ amount_cents, memo, sender: { id: hcb.withdrawnBy } })

/** What the stand-in HCB lists as having moved on that grant. A withdrawal is Printing Legion's. */
function movements(): object[] {
	const topUpCents = hcb.amountCents + hcb.withdrawnCents - hcb.issuedCents
	return [
		movement(hcb.issuedCents, "Grant to Buyer"),
		...(topUpCents > 0 ? [movement(topUpCents, "Topup of grant to Buyer")] : []),
		...(hcb.withdrawnCents > 0 ? [movement(-hcb.withdrawnCents, "Withdrawal from grant to Buyer")] : []),
	]
}

function answer(path: string, method: string): unknown {
	if (path.startsWith("/api/v4/cards/")) return { total_spent_cents: hcb.spentCents }
	if (method === "POST" && path.endsWith("/cancel")) return {}
	if (method === "POST" && path.endsWith("/topup")) {
		hcb.amountCents += hcb.topUpCents
		hcb.topUpTried = true
		if (hcb.topUpFails) throw new Error("socket closed")
	}
	const grants = path.endsWith("/organizations/test/card_grants")
	if (grants && method === "POST") throw new Error("socket closed")
	const grant = {
		allowed_merchants: ["m1"],
		amount_cents: hcb.amountCents,
		balance_cents: hcb.amountCents - hcb.spentCents,
		card_id: "crd_1",
		email,
		id: hcb.id,
		merchant_lock: ["m1"],
		status: "active",
		user: { email, id: "usr_1" },
	}
	if (grants) return hcb.id === "" ? [] : [grant]
	// Once a top-up's answer is lost, HCB cannot say what landed either.
	const disbursements = hcb.movementsHidden || (hcb.topUpFails && hcb.topUpTried) ? null : movements()
	return path.endsWith("/organizations/test")
		? { balance_cents: 1_000_000, users: [{ id: "usr_RKt626g" }] }
		: { ...grant, disbursements }
}

async function issuedCard(totalCredits: number, extra: { heldAt?: string; holdReason?: string } = {}) {
	const order = await db.orm.public.ShopOrder.create({
		deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
		itemNameSnapshot: "Item",
		quantity: 1,
		shopItemId: itemId,
		status: ShopOrderStatus.FULFILLED,
		totalCredits,
		unitCredits: totalCredits,
		userId,
		...extra,
	})
	hcb.id = `cdg_${order.id}`
	hcb.amountCents = totalCredits * 100
	hcb.issuedCents = totalCredits * 100
	hcb.movementsHidden = false
	hcb.spentCents = 0
	hcb.topUpFails = false
	hcb.topUpTried = false
	hcb.withdrawnBy = "usr_RKt626g"
	hcb.withdrawnCents = 0
	const card = await db.orm.public.HcbShopGrantCard.create({
		amountCents: totalCredits * 100,
		email,
		hcbCardGrantId: hcb.id,
		shopOrderId: order.id,
		status: HcbGrantCardStatus.ISSUED,
	})
	return { card, order }
}

/** A $10 card its buyer paid 20 coins to top up to $30, and the coins they had left after paying. */
async function toppedUpCard() {
	const { card, order } = await issuedCard(10)
	hcb.topUpCents = 2000
	await topUpPrizeCard({ cardId: card.id }, 2000, admin)
	return { card, charged: (await getBalances(db, userId)).total, order }
}

const seedCoins = () =>
	db.transaction(tx => appendLedgerEntry(tx, { amount: 100, kind: LedgerKind.ADMIN_ADJUSTMENT, note: "seed", userId }))

describe.skipIf(!scratch)("shop grant cards", () => {
	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ShopItem.create({ description: "An item", id: itemId, name: "Item", priceCredits: 10 })
		await db.transaction(tx =>
			appendLedgerEntry(tx, { amount: 500, kind: LedgerKind.ADMIN_ADJUSTMENT, note: "seed", userId }),
		)
	})

	beforeEach(() => {
		process.env.HCB_ACCESS_TOKEN = "test"
		process.env.HCB_BASE_URL = "http://hcb.invalid"
		process.env.HCB_ORG_SLUG = "test"
		process.env.SKIP_YSWS_VERIFICATION_CHECK = "true"
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the HCB client only ever calls it with a URL string
		globalThis.fetch = ((url: string, init?: RequestInit) =>
			// A throw in here is a dropped connection.
			Promise.try(() =>
				Response.json(answer(new URL(url).pathname, init?.method ?? "GET")),
			)) as unknown as typeof globalThis.fetch
	})

	afterEach(() => {
		globalThis.fetch = realFetch
		process.env = { ...realEnv }
	})

	afterAll(async () => {
		const cards = await db.orm.public.HcbShopGrantCard.where({ email }).select("id").all()
		await db.orm.public.HcbShopGrantTopUp.where(row =>
			row.shopGrantCardId.in(cards.map(card => card.id)),
		).deleteAndCount()
		await db.orm.public.HcbShopGrantCard.where({ email }).deleteAndCount()
		await db.orm.public.LedgerEntry.where({ userId }).deleteAndCount()
		await db.orm.public.ShopOrder.where({ userId }).deleteAndCount()
		await db.orm.public.ShopItem.where({ id: itemId }).deleteAndCount()
		await db.orm.public.AuditLog.where({ actorId: admin.id }).deleteAndCount()
		await db.orm.public.User.where({ id: userId }).deleteAndCount()
	})

	test("an order reopened by cancelling its unspent card is no longer held", async () => {
		const { card, order } = await issuedCard(10, { heldAt: "2026-01-01 00:00:00", holdReason: "Checking the address" })
		await cancelShopGrantCard(card.id, admin)
		const after = await db.orm.public.ShopOrder.whereUnique({ id: order.id }).firstOrThrow()
		expect(after).toMatchObject({ heldAt: null, holdReason: null, status: "PENDING" })
	})

	test("a create HCB never answered is not called failed until it has had time to land", async () => {
		const order = await db.orm.public.ShopOrder.create({
			deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
			itemNameSnapshot: "Item",
			quantity: 1,
			shopItemId: itemId,
			totalCredits: 10,
			unitCredits: 10,
			userId,
		})
		hcb.id = ""
		const { id, status } = await issueShopGrantCard(order.id, admin)
		expect(status).toBe(HcbGrantCardStatus.AMBIGUOUS)
		expect(await issueShopGrantCard(order.id, admin).catch(String)).toContain("ambiguous")
		expect((await reconcileShopGrantCard(id, admin)).status).toBe(HcbGrantCardStatus.AMBIGUOUS)

		const claimedAt = formatDbTimestamp(new Date(Date.now() - 6 * 60_000))
		await db.orm.public.HcbShopGrantCard.where({ id }).updateFirst({ claimedAt })
		expect((await reconcileShopGrantCard(id, admin)).status).toBe(HcbGrantCardStatus.FAILED)
	})

	test("cancelling an unspent card gives its top-up coins back once, to the pots that paid", async () => {
		const { card, order } = await issuedCard(10)
		// All but 5 of the coins are banked, so a 20 coin top-up takes from both pots.
		await db.transaction(async tx => {
			const { spendable } = await getBalances(tx, userId)
			const kind = LedgerKind.ADMIN_ADJUSTMENT
			await appendLedgerEntry(tx, { amount: 5 - spendable, kind, note: "seed", userId })
			await appendLedgerEntry(tx, { amount: 100, bucket: CoinBucket.BANKED, kind, note: "seed", userId })
		})
		const before = await getBalances(db, userId)
		hcb.topUpCents = 2000
		await topUpPrizeCard({ cardId: card.id }, 2000, admin)
		expect(await getBalances(db, userId)).toMatchObject({ banked: before.banked - 15, spendable: 0 })

		await cancelShopGrantCard(card.id, admin)
		expect(await getBalances(db, userId)).toEqual(before)

		// As if the first cancel's record had been lost: the coins are already back.
		await db.orm.public.HcbShopGrantCard.where({ id: card.id }).updateFirst({ status: HcbGrantCardStatus.ISSUED })
		await cancelShopGrantCard(card.id, admin)
		expect(await getBalances(db, userId)).toEqual(before)
		const audits = await db.orm.public.AuditLog.where({ action: "ADMIN_CANCEL_GRANT_CARD", targetId: order.id }).all()
		expect(audits.filter(row => JSON.stringify(row.metadata).includes('"topUpCoinsReturned":20'))).toHaveLength(1)
	})

	test("a top-up HCB cannot confirm blocks the cancel until it is settled", async () => {
		const { card } = await issuedCard(10)
		hcb.topUpCents = 700
		hcb.topUpFails = true
		expect(await topUpPrizeCard({ cardId: card.id }, 2000, admin).catch(String)).toContain("could not confirm")
		hcb.topUpFails = false
		await expect(cancelShopGrantCard(card.id, admin)).rejects.toThrow("no recorded outcome")
		// The send waits about ten seconds for HCB to settle before calling it unknown.
	}, 30_000)

	// Top-ups HCB could not confirm used to be audited as such instead of being left open.
	test("coins for a top-up already audited as unconfirmed stay taken, and the cancel says so", async () => {
		await seedCoins()
		const { card, charged, order } = await toppedUpCard()
		const [row] = await db.orm.public.AuditLog.where({
			action: "ADMIN_TOP_UP_SHOP_GRANT_CARD",
			targetId: order.id,
		}).all()
		assert(row && isRecordObject(row.metadata))
		await db.orm.public.AuditLog.where({ id: row.id }).updateFirst({ metadata: { ...row.metadata, landed: false } })
		// HCB's amount is not what every top-up would add up to, so nothing shows this one landed.
		hcb.amountCents = 1700
		await cancelShopGrantCard(card.id, admin)
		expect((await getBalances(db, userId)).total).toBe(charged)
		const audits = await db.orm.public.AuditLog.where({ action: "ADMIN_CANCEL_GRANT_CARD", targetId: order.id }).all()
		expect(audits[0]?.metadata).toMatchObject({ topUpCoinsHeld: 20 })
	})

	test("the sweep still owes an older card its order's coins after a coin-paid top-up", async () => {
		await db.orm.public.ShopItem.where({ id: itemId }).updateFirst({ grantCardMerchantIds: ["m1"] })
		const { card } = await issuedCard(50)
		// Issued at the item's cost, $20 short of the order's coins.
		hcb.amountCents = 3000
		hcb.topUpCents = 2000
		await topUpPrizeCard({ cardId: card.id }, 2000, admin)
		const sweep = async () =>
			(await runShopGrantCardTopUps({ actor: admin, dryRun: false })).outcomes.filter(o => o.cardId === card.id)

		// A top-up or cancel of the card in progress makes the sweep leave it for the next run.
		expect(await withCardTopUpLock(card.id, sweep)).toMatchObject([{ sent: false }])
		expect(hcb.amountCents).toBe(5000)

		// An answer that never came leaves the card blocked, because the money can still land.
		hcb.topUpFails = true
		hcb.topUpTried = false
		hcb.topUpCents = 0
		expect(await sweep()).toMatchObject([{ sent: false }])
		expect(await sweep()).toEqual([])
		const createdAt = formatDbTimestamp(new Date(Date.now() - 11 * 60_000))
		await db.orm.public.HcbShopGrantTopUp.where({ shopGrantCardId: card.id }).updateFirst({ createdAt })
		hcb.topUpFails = false
		hcb.topUpCents = 2000

		expect(await sweep()).toMatchObject([{ amountCents: 2000, sent: true }])
		expect(hcb.amountCents).toBe(7000)
		expect(await sweep()).toEqual([])
	})

	test("a card that was spent from gives back a coin per whole dollar left, up to what was paid", async () => {
		await seedCoins()
		const barely = await toppedUpCard()
		hcb.spentCents = 100
		await cancelShopGrantCard(barely.card.id, admin)
		expect((await getBalances(db, userId)).total).toBe(barely.charged + 20)

		const mostly = await toppedUpCard()
		hcb.spentCents = 2250
		await cancelShopGrantCard(mostly.card.id, admin)
		expect((await getBalances(db, userId)).total).toBe(mostly.charged + 7)
	})

	test("a retried cancel waits until HCB can say what the card was given, rather than keep the coins", async () => {
		await seedCoins()
		const { card, charged } = await toppedUpCard()
		hcb.spentCents = 100
		// An earlier try recorded the spend and got no further.
		await db.orm.public.HcbShopGrantCard.where({ id: card.id }).updateFirst({ spentCents: 100 })
		hcb.movementsHidden = true
		expect(await cancelShopGrantCard(card.id, admin).catch(String)).toContain("could not list")
		hcb.movementsHidden = false
		await cancelShopGrantCard(card.id, admin)
		expect((await getBalances(db, userId)).total).toBe(charged + 20)
	})

	test("money Printing Legion withdrew is spent, so its coins stay taken and the sweep does not send it again", async () => {
		await seedCoins()
		const { card, charged } = await toppedUpCard()
		hcb.withdrawnCents = 2500
		hcb.amountCents -= 2500
		const plan = await runShopGrantCardTopUps({ actor: admin, dryRun: true })
		expect(plan.outcomes.filter(o => o.cardId === card.id)).toEqual([])
		await cancelShopGrantCard(card.id, admin)
		expect((await getBalances(db, userId)).total).toBe(charged + 5)
	})

	test("a card staff emptied, to move its money to another card, is not filled again", async () => {
		await db.orm.public.ShopItem.where({ id: itemId }).updateFirst({ grantCardMerchantIds: ["m1"] })
		const { card } = await issuedCard(13)
		hcb.withdrawnBy = "usr_staff"
		hcb.withdrawnCents = 1300
		hcb.amountCents = 0
		const { outcomes } = await runShopGrantCardTopUps({ actor: admin, dryRun: false })
		expect(outcomes.filter(o => o.cardId === card.id)).toEqual([])
		expect(hcb.amountCents).toBe(0)
	})

	test("a card its buyer handed back returns its unspent top-up coins once, and a held return pays nothing", async () => {
		await seedCoins()
		const { card, charged } = await toppedUpCard()
		await db.orm.public.HcbShopGrantCard.where({ id: card.id }).updateFirst({ status: HcbGrantCardStatus.RETURNED })
		const back = { cardId: card.id, grantedCents: 3000, hcbStatus: MAKER_RETURN_STATUS, spentCents: 1800 }
		expect(await syncPrizeTopUpReturns([{ ...back, hcbStatus: "canceled" }])).toBe(0)
		expect(await syncPrizeTopUpReturns([back])).toBe(12)
		expect(await syncPrizeTopUpReturns([back])).toBe(0)
		expect((await getBalances(db, userId)).total).toBe(charged + 12)
	})
})
