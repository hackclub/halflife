import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, Phase, ShopDeliveryPreference, Theme } from "@/lib/enums"
import { findMakerGrantCards } from "@/lib/grant-card-lookup"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_lookup_e2e bun --conditions=react-server test src/lib/grant-card-lookup.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const userId = `lookup-user-${suffix}`
const projectId = `lookup-project-${suffix}`
const email = `lookup-${suffix}@example.com`
const grantId = `lookupgrant${suffix}`
const shopGrantId = `lookupshop${suffix}`

describe.skipIf(!scratch)("finding a maker's grant cards", () => {
	const itemId = `lookup-item-${suffix}`
	let cardId = ""
	let order = { id: "", orderNumber: 0 }

	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({ id: projectId, theme: Theme.PCB, title: "Lookup test", userId })
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 2500,
		})
		const card = await db.orm.public.HcbGrantCard.create({
			amountCents: 2500,
			batchId: batch.id,
			email,
			// As HCB answers it, prefix and all.
			hcbCardGrantId: `cdg_${grantId}`,
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.ISSUED,
			themeProjectId: projectId,
			userId,
		})
		cardId = card.id

		await db.orm.public.ShopItem.create({ description: "An item", id: itemId, name: "Item", priceCredits: 10 })
		order = await db.orm.public.ShopOrder.create({
			deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
			itemNameSnapshot: "Item",
			quantity: 1,
			shopItemId: itemId,
			totalCredits: 10,
			unitCredits: 10,
			userId,
		})
		await db.orm.public.HcbShopGrantCard.create({
			amountCents: 1000,
			email,
			hcbCardGrantId: `cdg_${shopGrantId}`,
			shopOrderId: order.id,
			status: HcbGrantCardStatus.ISSUED,
		})
	})

	afterAll(async () => {
		await db.orm.public.HcbShopGrantCard.where({ shopOrderId: order.id }).deleteAll()
		await db.orm.public.ShopOrder.where({ userId }).deleteAll()
		await db.orm.public.ShopItem.where({ id: itemId }).deleteAll()
		await db.orm.public.HcbGrantCard.where({ userId }).deleteAll()
		await db.orm.public.HcbGrantCardBatch.where({ fingerprint: suffix }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: projectId }).deleteAll()
		await db.orm.public.User.where({ id: userId }).deleteAll()
	})

	test("matches by email, grant id, card id, project id and user id, each listing every card", async () => {
		for (const query of [email, grantId, `cdg_${grantId}`, cardId, projectId, userId]) {
			const found = await findMakerGrantCards(query)
			expect(found?.maker.id).toBe(userId)
			expect(found?.cards.project.map(card => card.hcbCardGrantId)).toEqual([`cdg_${grantId}`])
		}
	})

	test("an HCB grant link finds the maker through the card", async () => {
		const found = await findMakerGrantCards(`https://hcb.hackclub.com/grants/${grantId}`)
		expect(found?.maker.id).toBe(userId)
		expect(found?.matchedBy).toBe("card")
	})

	test("a prize card is found by its grant link, its order and its order number", async () => {
		for (const query of [
			`https://hcb.hackclub.com/grants/${shopGrantId}`,
			`https://halflife.hackclub.com/admin/fulfillment?order=${order.id}`,
			`#${order.orderNumber}`,
		]) {
			const found = await findMakerGrantCards(query)
			expect(found?.maker.id).toBe(userId)
			expect(found?.cards.shop.map(card => card.orderNumber)).toEqual([order.orderNumber])
		}
	})

	test("nothing matches a made-up address", async () => {
		expect(await findMakerGrantCards(`nobody-${suffix}@example.com`)).toBeNull()
	})
})
