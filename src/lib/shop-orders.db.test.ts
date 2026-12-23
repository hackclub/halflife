import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardStatus, ShopDeliveryPreference, ShopFulfillmentStage, ShopPurchaseStatus } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getShopOrdersFor, purchase } from "@/lib/shop"
import { createShopPurchase, updateShopPurchase } from "@/lib/shop-purchase-admin"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_shop_e2e bun --conditions=react-server test src/lib/shop-orders.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `shop-orders-${suffix}@example.com`
const userId = `shop-orders-user-${suffix}`
const itemId = `shop-orders-item-${suffix}`
const vendorId = `shop-orders-vendor-${suffix}`

const placeOrder = (deliveryPreference: ShopDeliveryPreference, idempotencyKey: string | null = null) =>
	db.orm.public.ShopOrder.create({
		deliveryPreference,
		idempotencyKey,
		itemNameSnapshot: "Item",
		quantity: 1,
		shopItemId: itemId,
		totalCredits: 10,
		unitCredits: 10,
		userId,
	})

const stageOf = async (id: string): Promise<ShopFulfillmentStage> =>
	(await db.orm.public.ShopOrder.whereUnique({ id }).select("fulfillmentStage").firstOrThrow()).fulfillmentStage

describe.skipIf(!scratch)("shop orders", () => {
	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ShopItem.create({ description: "An item", id: itemId, name: "Item", priceCredits: 10 })
	})

	afterAll(async () => {
		await db.orm.public.ShopOrderPurchase.where({ vendorId }).deleteAndCount()
		await db.orm.public.ShopVendor.where({ id: vendorId }).deleteAndCount()
		await db.orm.public.HcbShopGrantCard.where({ email }).deleteAndCount()
		await db.orm.public.ShopOrder.where({ userId }).deleteAndCount()
		await db.orm.public.ShopItem.where({ id: itemId }).deleteAndCount()
		await db.orm.public.User.where({ id: userId }).deleteAndCount()
	})

	test("a buyer sees the latest card attempt, and no link to a card that is gone", async () => {
		const order = await placeOrder(ShopDeliveryPreference.GRANT_CARD)
		const attempt = (createdAt: string, status: HcbGrantCardStatus, hcbCardGrantId: string | null) =>
			db.orm.public.HcbShopGrantCard.create({
				amountCents: 1000,
				createdAt,
				email,
				hcbCardGrantId,
				issuedAt: hcbCardGrantId === null ? null : createdAt,
				shopOrderId: order.id,
				status,
			})
		// Inserted newest first, so an unordered read would keep the failed attempt.
		const issued = await attempt("2026-02-02 00:00:00", HcbGrantCardStatus.ISSUED, `cdg_${suffix}`)
		await attempt("2026-02-01 00:00:00", HcbGrantCardStatus.FAILED, null)
		const shown = async () => (await getShopOrdersFor(userId)).find(row => row.id === order.id)

		expect(await shown()).toMatchObject({ grantCardStatus: "ISSUED" })
		expect((await shown())?.grantCardUrl).toContain(suffix)

		await db.orm.public.HcbShopGrantCard.where({ id: issued.id }).updateFirst({ status: HcbGrantCardStatus.CANCELED })
		expect(await shown()).toMatchObject({ grantCardStatus: "CANCELED", grantCardUrl: null })
	})

	test("a retried purchase hands back its order only for the same delivery choice", async () => {
		const key = `key-${suffix}`
		const order = await placeOrder(ShopDeliveryPreference.SHIP, key)
		expect((await purchase(userId, itemId, 1, ShopDeliveryPreference.SHIP, key)).id).toBe(order.id)
		const other = await purchase(userId, itemId, 1, ShopDeliveryPreference.GRANT_CARD, key).catch(String)
		expect(other).toContain("other delivery choice")
	})

	test("saving a vendor order again leaves a corrected stage alone until its status changes", async () => {
		await db.orm.public.ShopVendor.create({ id: vendorId, name: "Vendor", slug: vendorId })
		const actor = { email, id: userId }
		const order = await placeOrder(ShopDeliveryPreference.SHIP)
		const added = await placeOrder(ShopDeliveryPreference.SHIP)
		const lines = [{ quantity: 1, shopOrderId: order.id }]
		const bought = await createShopPurchase(
			{
				costCents: null,
				currency: null,
				deliveredAt: null,
				lines,
				note: "",
				orderedAt: null,
				status: ShopPurchaseStatus.PLACED,
				trackingCarrier: "",
				trackingNumber: "",
				vendorId,
				vendorOrderRef: "",
				vendorUrl: null,
			},
			actor,
		)
		const id = bought?.id ?? ""
		expect(await stageOf(order.id)).toBe(ShopFulfillmentStage.ORDERED)

		await db.orm.public.ShopOrder.where({ id: order.id }).updateFirst({
			fulfillmentStage: ShopFulfillmentStage.UNFULFILLED,
		})
		await updateShopPurchase(
			id,
			{ lines: [...lines, { quantity: 1, shopOrderId: added.id }], note: "typo", status: ShopPurchaseStatus.PLACED },
			actor,
		)
		expect(await stageOf(order.id)).toBe(ShopFulfillmentStage.UNFULFILLED)
		expect(await stageOf(added.id)).toBe(ShopFulfillmentStage.ORDERED)

		await updateShopPurchase(id, { status: ShopPurchaseStatus.SHIPPED }, actor)
		expect(await stageOf(order.id)).not.toBe(ShopFulfillmentStage.UNFULFILLED)
	})
})
