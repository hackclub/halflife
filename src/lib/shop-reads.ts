import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { type Balances, getBalances, spendableFor } from "@/lib/currency"
import { ShopItemCategory, ShopOrderStatus } from "@/lib/enums"
import { getPrinterQualification } from "@/lib/printer"
import db from "@/lib/prisma8"
import { countryOfTimezone } from "@/lib/regions"

import {
	type ShopOrderPublic,
	type ShopOrderStaffView,
	shopOrderPublicFields,
	shopOrderStaffFields,
	toShopOrderPublic,
	toShopOrderStaffView,
} from "@/lib/shop-order-views"

/**
 * The catalogue row as a participant sees it.
 *
 * `costUsd` is deliberately absent: it is what Hack Club pays for the item, not what it costs the buyer. The old `...item` spread shipped it to the browser in the RSC payload even though nothing rendered it.
 */
export type ShopItemPublic = Omit<
	Models.public_ShopItem,
	"costUsd" | "grantCardMerchantIds" | "grantCardMerchants" | "orders" | "regionPrices"
>

/** One staff-view row, for the fulfilment console and the decision response. */
export async function getStaffOrder(id: string): Promise<ShopOrderStaffView | null> {
	const row = await db.orm.public.ShopOrder.whereUnique({ id })
		.select(...shopOrderStaffFields)
		.include("notes", notes => notes.select("authorId", "body", "createdAt").orderBy(note => note.createdAt.asc()))
		.first()
	return row ? toShopOrderStaffView(row) : null
}

export interface ShopItemView extends ShopItemPublic {
	/** Against the pot this item may be paid from, not against the total. */
	affordable: boolean
	locked: boolean
	lockReason: string | null
	ownedCount: number
}

/** Regions staff sell to, for the shop's price picker. Active only. */
export interface ShopRegionOption {
	id: string
	name: string
}

export async function listActiveShopRegions(): Promise<ShopRegionOption[]> {
	const rows = await db.orm.public.ShopRegion.where({ active: true })
		.orderBy([region => region.sortOrder.asc(), region => region.name.asc()])
		.select("id", "name")
		.all()
	return rows
}

/**
 * The region whose prices a participant sees and pays, and the country their timezone places them in.
 *
 * One read of the user row for both: the shop needs the region for pricing and the country for the printer notice, and asking twice for the same row is a query the page does not need to spend. A region deactivated after being picked reads as base, so flipping one off never strands anyone on prices that no longer exist.
 */
async function shopContextFor(userId: string): Promise<{ regionId: string | null; country: string }> {
	const user = await db.orm.public.User.whereUnique({ id: userId })
		.select("timezone")
		.include("shopRegion", region => region.select("active", "id"))
		.first()
	return {
		country: countryOfTimezone(user?.timezone),
		regionId: user?.shopRegion?.active ? user.shopRegion.id : null,
	}
}

export async function getShopItemsFor(userId: string): Promise<{
	items: ShopItemView[]
	balances: Balances
	regions: ShopRegionOption[]
	regionId: string | null
	/** The country the account's timezone places it in, for the printer notice. */
	country: string
}> {
	const [items, balances, qualification, orders, regions, context] = await Promise.all([
		// Explicit `select`, never the whole row: a new internal column added to ShopItem must not silently start reaching participants. Printers are not sold in the shop. They stay in the catalogue – the goal tracker and printer awards read them – but never reach this list.
		db.orm.public.ShopItem.where({ active: true })
			.where(item => item.category.neq(ShopItemCategory.PRINTER))
			.orderBy([item => item.sortOrder.asc(), item => item.name.asc()])
			.select(
				"active",
				"category",
				"createdAt",
				"description",
				"id",
				"imageUrl",
				"maxPerUser",
				"name",
				"priceCredits",
				"requiresPrinterQualified",
				"sortOrder",
				"stock",
				"updatedAt",
			)
			.include("regionPrices", prices => prices.select("priceCredits", "regionId"))
			.all(),
		db.transaction(tx => getBalances(tx, userId)),
		getPrinterQualification(userId),
		db.orm.public.ShopOrder.where({ userId })
			.where(order => order.status.notIn([ShopOrderStatus.REJECTED, ShopOrderStatus.CANCELLED]))
			.groupBy("shopItemId")
			.aggregate(group => ({ quantity: group.sum("quantity") })),
		listActiveShopRegions(),
		shopContextFor(userId),
	])

	const owned = new Map(orders.map(o => [o.shopItemId, o.quantity ?? 0]))

	const view = items.map(item => {
		const ownedCount = owned.get(item.id) ?? 0
		let locked = false
		let lockReason: string | null = null

		if (item.requiresPrinterQualified && !qualification.qualified) {
			locked = true
			lockReason = `Ship all ${qualification.required} projects to unlock (${qualification.shippedCount} so far)`
		} else if (item.maxPerUser > 0 && ownedCount >= item.maxPerUser) {
			locked = true
			lockReason = "You already have this"
		} else if (item.stock !== null && item.stock <= 0) {
			locked = true
			lockReason = "Out of stock"
		}

		// A regional override replaces the base price wherever this participant is concerned – display and purchase read the same number, so the shelf can never advertise a price the till refuses.
		const { regionPrices, ...base } = item
		const priceCredits =
			context.regionId === null
				? item.priceCredits
				: (regionPrices.find(r => r.regionId === context.regionId)?.priceCredits ?? item.priceCredits)

		// Every coin is spendable on anything, so affordability compares the whole balance against the price – display and purchase read the same number, so the shelf can never advertise a price the till refuses.
		const payableFrom = spendableFor(balances, item.category)
		return Object.assign(base, {
			affordable: payableFrom >= priceCredits,
			locked,
			lockReason,
			ownedCount,
			priceCredits,
		})
	})

	// The sticker sheet is the one item pinned above the shelf order: it is the cheap add-on people put in alongside a real order, and an admin's sort order should not bury it.
	const stickerSheet = (item: (typeof view)[number]) => `${item.id} ${item.name}`.toLowerCase().includes("sticker")

	return {
		balances,
		country: context.country,
		items: [...view.filter(stickerSheet), ...view.filter(item => !stickerSheet(item))],
		regionId: context.regionId,
		regions,
	}
}

/**
 * A participant's own orders, newest first, for the orders page.
 *
 * Bounded because this is a history rather than an archive: a season is ten weeks, and a page can grow a cursor if it ever needs one.
 */
export async function getShopOrdersFor(userId: string, limit = 50): Promise<ShopOrderPublic[]> {
	const rows = await db.orm.public.ShopOrder.where({ userId })
		.orderBy([order => order.placedAt.desc(), order => order.id.desc()])
		.limit(limit)
		.select(...shopOrderPublicFields)
		.all()
	// Each order's grant card, when it was paid for that way, so the issued date can be shown without a second read per order.
	const cards =
		rows.length === 0
			? []
			: await db.orm.public.HcbShopGrantCard.where(card => card.shopOrderId.in(rows.map(row => row.id)))
					// Oldest first, so the latest attempt is the one the map keeps.
					.orderBy([card => card.createdAt.asc(), card => card.id.asc()])
					.select("hcbCardGrantId", "issuedAt", "shopOrderId", "status")
					.all()
	const byOrder = new Map(cards.map(card => [card.shopOrderId, card] as const))
	return rows.map(row => toShopOrderPublic(row, byOrder.get(row.id) ?? null))
}
