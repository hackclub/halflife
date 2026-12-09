import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { THEMES_REQUIRED_FOR_PRINTER } from "@/lib/config/program"
import { appendLedgerEntry, type Balances, getBalances, lockUserCredit, spendableFor } from "@/lib/currency"
import {
	CoinBucket,
	HcbGrantCardStatus,
	LedgerKind,
	PhaseStatus,
	ShopDeliveryPreference,
	ShopFulfillmentStage,
	ShopItemCategory,
	ShopOrderStatus,
} from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isIdentityVerified } from "@/lib/hca-profile"
import { assertPayoutAllowed } from "@/lib/moderation"
import { getPrinterQualification } from "@/lib/printer"
import db, { type DbOrTx } from "@/lib/prisma8"
import { getShopAccess, SHOP_CLOSED_MESSAGE, shopGraceAccess } from "@/lib/program"
import { countryOfTimezone } from "@/lib/regions"
import { sanitize } from "@/lib/sanitize"
import { shopCardTargetCents } from "@/lib/shop-grant-card-topup-policy"
import { canCancelOrder, cancelBlockedReason, isLiveShopCard } from "@/lib/shop-order"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * The catalogue row as a participant sees it.
 *
 * `costUsd` is deliberately absent: it is what Hack Club pays for the item, not what it costs the buyer. The old `...item` spread shipped it to the browser in the RSC payload even though nothing rendered it.
 */
export type ShopItemPublic = Omit<
	Models.public_ShopItem,
	"costUsd" | "grantCardMerchantIds" | "grantCardMerchants" | "orders" | "regionPrices"
>

/**
 * The buyer's own view of an order, shared by the purchase response and the order list so the two cannot drift. `unitCostUsd` (what Hack Club pays), the encrypted address/phone and `lastActorId` are staff-side and never selected. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns.
 */
export interface ShopOrderPublic {
	cancellationReason: string | null
	cancelledAt: Date | null
	deliveryPreference: Models.public_ShopOrder["deliveryPreference"]
	fulfilledAt: Date | null
	fulfillmentMethod: Models.public_ShopOrder["fulfillmentMethod"]
	fulfillmentStage: Models.public_ShopOrder["fulfillmentStage"]
	fulfillmentUpdatedAt: Date | null
	heldAt: Date | null
	holdReason: string | null
	id: string
	itemNameSnapshot: string
	orderNumber: number
	placedAt: Date
	quantity: number
	rejectedAt: Date | null
	rejectionReason: string | null
	shopItemId: string
	status: Models.public_ShopOrder["status"]
	totalCredits: number
	trackingCarrier: string | null
	trackingNumber: string | null
	unitCredits: number
}

/** The fields of the buyer's view, for selects. */
export const shopOrderPublicFields = [
	"cancellationReason",
	"cancelledAt",
	"deliveryPreference",
	"fulfilledAt",
	"fulfillmentMethod",
	"fulfillmentStage",
	"fulfillmentUpdatedAt",
	"heldAt",
	"holdReason",
	"id",
	"itemNameSnapshot",
	"orderNumber",
	"placedAt",
	"quantity",
	"rejectedAt",
	"rejectionReason",
	"shopItemId",
	"status",
	"totalCredits",
	"trackingCarrier",
	"trackingNumber",
	"unitCredits",
] as const

/**
 * What a FULFILL_ORDERS surface may see. `unitCostUsd` (what Hack Club pays) is needed to price a shipment, but the encrypted address/phone and `lastActorId` are not, and a route that returns a whole row ships them by accident.
 *
 * What the buyer wrote about the order. Staff are the ones who fulfil it, so it is theirs to read; the buyer's own view above leaves it out, because it is a note to staff rather than part of the order's state.
 */
export const shopOrderStaffFields = [...shopOrderPublicFields, "grantCardMerchantIds", "unitCostUsd", "userId"] as const

/** One staff-view row as Prisma 8 reads it: timestamps stay text until each reader parses them. */
export type ShopOrderStaffRow = Pick<Models.public_ShopOrder, (typeof shopOrderStaffFields)[number]> & {
	notes: { authorId: string; body: string; createdAt: string }[]
}

export interface ShopOrderStaffView
	extends Omit<
		ShopOrderStaffRow,
		"cancelledAt" | "fulfilledAt" | "fulfillmentUpdatedAt" | "heldAt" | "placedAt" | "rejectedAt" | "notes"
	> {
	cancelledAt: Date | null
	fulfilledAt: Date | null
	fulfillmentUpdatedAt: Date | null
	heldAt: Date | null
	notes: { authorId: string; body: string; createdAt: Date }[]
	placedAt: Date
	rejectedAt: Date | null
}

export function toShopOrderStaffView(row: ShopOrderStaffRow): ShopOrderStaffView {
	return {
		...row,
		cancelledAt: parseNullableTimestamp(row.cancelledAt),
		fulfilledAt: parseNullableTimestamp(row.fulfilledAt),
		fulfillmentUpdatedAt: parseNullableTimestamp(row.fulfillmentUpdatedAt),
		heldAt: parseNullableTimestamp(row.heldAt),
		notes: row.notes.map(note => ({ ...note, createdAt: parseDbTimestamp(note.createdAt) })),
		placedAt: parseDbTimestamp(row.placedAt),
		rejectedAt: parseNullableTimestamp(row.rejectedAt),
	}
}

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

/** Parse a public-view order row's timestamps. Prisma 8 reads them as PostgreSQL text. */
type ShopOrderPublicRow = Pick<Models.public_ShopOrder, (typeof shopOrderPublicFields)[number]>

export function toShopOrderPublic(row: ShopOrderPublicRow): ShopOrderPublic {
	return {
		...row,
		cancelledAt: parseNullableTimestamp(row.cancelledAt),
		fulfilledAt: parseNullableTimestamp(row.fulfilledAt),
		fulfillmentUpdatedAt: parseNullableTimestamp(row.fulfillmentUpdatedAt),
		heldAt: parseNullableTimestamp(row.heldAt),
		placedAt: parseDbTimestamp(row.placedAt),
		rejectedAt: parseNullableTimestamp(row.rejectedAt),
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
	return rows.map(toShopOrderPublic)
}

/**
 * The order a retried purchase already made, if there is one. Read ahead of the shop, item and qualification gates as well as inside the transaction: a retry after the shop has closed, or the item has been retired, must still get back the order whose coins were spent. A key whose order was refused afterwards is not a success to hand back.
 */
async function replayPurchase(conn: DbOrTx, userId: string, idempotencyKey: string): Promise<ShopOrderPublic | null> {
	const existing = await conn.orm.public.ShopOrder.where({ idempotencyKey, userId })
		.select(...shopOrderPublicFields)
		.first()
	if (!existing) return null
	if (existing.status === ShopOrderStatus.REJECTED || existing.status === ShopOrderStatus.CANCELLED)
		throw new HttpError("CONFLICT", "That order has already been rejected or cancelled")
	return toShopOrderPublic(existing)
}

/**
 * The shop is open for this buyer: the programme has it open, or it closed inside a grace window they still have. Read inside the transaction so a close that lands between the pre-check and the lock still stops the purchase.
 */
async function assertShopOpenFor(tx: DbOrTx, userId: string): Promise<void> {
	const settings = await tx.orm.public.ProgramSettings.whereUnique({ id: "singleton" }).first()
	if (!settings?.shopOpen) throw new HttpError("SHOP_CLOSED", SHOP_CLOSED_MESSAGE)
	if (!settings.shopClosesAt || parseDbTimestamp(settings.shopClosesAt) > new Date()) return

	const [awaitingReview, lastReview] = await Promise.all([
		tx.orm.public.ThemeProject.where({ deletedAt: null, userId })
			.where(project => or(project.designStatus.eq("in_review"), project.buildStatus.eq("in_review")))
			.aggregate(a => ({ count: a.count() })),
		tx.orm.public.ThemeProject.where({ deletedAt: null, userId }).aggregate(a => ({
			buildReviewedAt: a.max("buildReviewedAt"),
			designReviewedAt: a.max("designReviewedAt"),
		})),
	])
	const grace = shopGraceAccess(settings, {
		awaitingReview: awaitingReview.count,
		buildReviewedAt: parseNullableTimestamp(lastReview.buildReviewedAt),
		designReviewedAt: parseNullableTimestamp(lastReview.designReviewedAt),
	})
	if (!grace.open) throw new HttpError("SHOP_CLOSED", SHOP_CLOSED_MESSAGE)
}

/** Printer parts are behind the printer qualification, which counts only approved, unshipped-or-not projects in both phases. Re-checked under the lock for the same reason as the shop gate. */
async function assertPrinterUnlocked(tx: DbOrTx, userId: string): Promise<void> {
	const shipped = await tx.orm.public.ThemeProject.where({
		buildStatus: PhaseStatus.approved,
		deletedAt: null,
		designStatus: PhaseStatus.approved,
		userId,
	}).aggregate(a => ({ count: a.count() }))
	if (shipped.count < THEMES_REQUIRED_FOR_PRINTER)
		throw new HttpError("ITEM_LOCKED", "This item is locked for your account")
}

/** How many of this item the buyer already holds, not counting refused or cancelled orders, must leave room for `quantity` more. */
async function assertWithinPurchaseLimit(
	tx: DbOrTx,
	userId: string,
	item: Pick<Models.public_ShopItem, "id" | "maxPerUser">,
	quantity: number,
): Promise<void> {
	if (item.maxPerUser <= 0) return
	const owned = await tx.orm.public.ShopOrder.where({ shopItemId: item.id, userId })
		.where(shopOrder => shopOrder.status.notIn([ShopOrderStatus.REJECTED, ShopOrderStatus.CANCELLED]))
		.aggregate(a => ({ quantity: a.sum("quantity") }))
	const held = owned.quantity ?? 0
	if (held + quantity > item.maxPerUser)
		throw new HttpError(
			"PURCHASE_LIMIT",
			held > 0
				? `You already have ${held} of this item. The limit is ${item.maxPerUser} per person.`
				: `Limit ${item.maxPerUser} per person`,
		)
}

/**
 * Take the price out of the buyer's coins. Every coin is spendable on anything, so a purchase is paid out of the whole balance – but the whole balance is not in one pot. The debit follows the coins: the spendable pot first, then the legacy banked pot for whatever is left. Writing the whole debit against SPENDABLE would drive that pot negative whenever the coins happen to sit in BANKED, and a negative pot is a state nothing else in the app is willing to create. The refund path reads these rows back, so each pot is given back exactly what it paid.
 */
async function debitPurchase(
	tx: DbOrTx,
	args: { balances: Balances; name: string; orderId: string; quantity: number; totalCredits: number; userId: string },
): Promise<void> {
	let remaining = args.totalCredits
	for (const bucket of [CoinBucket.SPENDABLE, CoinBucket.BANKED]) {
		if (remaining <= 0) break
		const available = bucket === CoinBucket.SPENDABLE ? args.balances.spendable : args.balances.banked
		const amount = Math.min(Math.max(available, 0), remaining)
		if (amount <= 0) continue
		await appendLedgerEntry(tx, {
			amount: -amount,
			bucket,
			createdById: args.userId,
			kind: LedgerKind.SHOP_PURCHASE,
			note: `${args.quantity}× ${args.name}`,
			shopOrderId: args.orderId,
			userId: args.userId,
		})
		remaining -= amount
	}
	// Only reachable when a pot is already negative, which the combined check above cannot see. The purchase is refused rather than deepening the hole.
	if (remaining > 0) throw new HttpError("INSUFFICIENT_CREDIT", `You need ${remaining} more to buy this`)
}

/** Conditional, so stock cannot go negative even if two people buy the last unit at once – the loser matches no row and rolls back. */
async function decrementStock(tx: DbOrTx, shopItemId: string, quantity: number): Promise<void> {
	const stockPlan = tx.raw
		.sql`UPDATE "shop_item" SET "stock" = "stock" - ${quantity} WHERE "id" = ${shopItemId} AND "stock" >= ${quantity}`
		.affectedCount()
		.build()
	const { affectedRows } = await tx.execute(stockPlan)
	if (affectedRows !== 1) throw new HttpError("OUT_OF_STOCK", "Not enough stock left")
}

/**
 * Buy something.
 *
 * The whole thing runs under a per-user advisory lock. The ledger's `@@unique([shopOrderId, kind, bucket])` only stops one order being charged twice – two concurrent purchases mint two different order ids and collide with nothing, so without the lock ten parallel requests all read the same balance and all succeed.
 *
 * `note` is the buyer's own words for the staff who fulfil the order. It is written inside the transaction, against the order, with the buyer as its author – so a note that is accepted is a note that is kept, rather than one that is silently dropped on the floor.
 */
export async function purchase(
	userId: string,
	shopItemId: string,
	quantity: number,
	deliveryPreference: ShopDeliveryPreference,
	idempotencyKey?: string,
	note?: string | null,
): Promise<ShopOrderPublic> {
	if (idempotencyKey) {
		const replay = await replayPurchase(db, userId, idempotencyKey)
		if (replay) return replay
	}

	const access = await getShopAccess(userId)
	if (!access.open) throw new HttpError("SHOP_CLOSED", SHOP_CLOSED_MESSAGE)

	// The fraud flag blocks spending like it blocks submitting: flagged accounts cannot move credit or receive shipments until an admin clears them. Read fresh here, and re-checked under the credit lock below, so a flag set mid-purchase still stops it.
	const flagged = await db.orm.public.User.whereUnique({ id: userId }).select("fraudFlagged").first()
	if (flagged?.fraudFlagged) throw new HttpError("FORBIDDEN", "Your account is under review. Reach out in Slack.")

	// Spending is where identity is asked for. It used to be asked at submit, which turned the last step of a finished week into a wall for anyone who had not got round to verifying – and the shop is the one thing money and a shipping address are actually behind. Checked before the transaction rather than inside it: it is the buyer's own state, read fresh, and nothing concurrent here can undo it.
	if (!(await isIdentityVerified(userId)))
		throw new HttpError("NOT_VERIFIED", "Identity verification is required to buy things. Verify at auth.hackclub.com.")

	const item = await db.orm.public.ShopItem.whereUnique({ id: shopItemId }).first()
	if (!item?.active) throw new HttpError("NOT_FOUND", "Item not found")

	// The note is read as plain text, so its markup is stripped before anything is stored – outside the transaction, because it is work that has nothing to do with the rows.
	const body = note ? sanitize(note) : null

	if (item.requiresPrinterQualified) {
		const qualification = await getPrinterQualification(userId)
		if (!qualification.qualified)
			throw new HttpError("ITEM_LOCKED", `Ship all ${qualification.required} projects to unlock this`)
	}

	return db.transaction(async tx => {
		await lockUserCredit(tx, userId)

		// The same per-user lock serializes two requests sharing a key, so the loser always sees the winner's row.
		// Read before the gates below, exactly as the replay outside the transaction is: a retry of a purchase that
		// already went through must hand back that order even if the shop has since closed or a qualification lapsed.
		if (idempotencyKey) {
			const replay = await replayPurchase(tx, userId, idempotencyKey)
			if (replay) return replay
		}

		// Re-checked inside the transaction, and the whole payout block rather than only the fraud flag: a
		// suspension or ban landing between the gate and the lock must still stop the debit, exactly as a flag
		// does, or the coins are trapped in an order nothing may ship or pay for until the penalty lifts.
		await assertPayoutAllowed(tx, userId)

		// Re-checked inside the transaction: the pre-check above ran against reads taken before the lock, so a shop-close or a qualification-revoke in between must not still complete. Read off the transaction so this sees a consistent snapshot.
		await assertShopOpenFor(tx, userId)
		if (item.requiresPrinterQualified) await assertPrinterUnlocked(tx, userId)

		// The buyer's region, re-read here rather than trusted from the shelf: the price on the order is whatever this resolves to, so display and charge cannot drift apart.
		const buyer = await tx.orm.public.User.whereUnique({ id: userId })
			.include("shopRegion", region => region.select("active", "id"))
			.first()
		const buyerRegionId = buyer?.shopRegion?.active ? buyer.shopRegion.id : null
		const regional =
			buyerRegionId === null
				? null
				: await tx.orm.public.ShopItemRegionPrice.where({ regionId: buyerRegionId, shopItemId })
						.select("priceCredits")
						.first()
		// Re-read stock inside the transaction; the catalogue page may be stale.
		const fresh = await tx.orm.public.ShopItem.whereUnique({ id: shopItemId }).first()
		// A printer is hidden from the shop, so it is as good as not there: a request for one by id is refused the same way a retired item is.
		if (!fresh?.active || fresh.category === ShopItemCategory.PRINTER)
			throw new HttpError("NOT_FOUND", "Item not found")
		if (fresh.stock !== null && fresh.stock < quantity) throw new HttpError("OUT_OF_STOCK", "Not enough stock left")

		await assertWithinPurchaseLimit(tx, userId, fresh, quantity)

		const unitPrice = regional?.priceCredits ?? fresh.priceCredits
		const totalCredits = unitPrice * quantity
		// A grant card is worth the coins the order spends, a dollar a coin, fixed now so a later price change cannot move it. Only an order with no coins has nothing to put on a card.
		const grantCardCents =
			deliveryPreference === ShopDeliveryPreference.GRANT_CARD ? shopCardTargetCents(totalCredits) : null
		if (deliveryPreference === ShopDeliveryPreference.GRANT_CARD && grantCardCents === null)
			throw new HttpError("VALIDATION_FAILED", "This item has no coin price to put on a grant card. Ship it instead.")
		const balances = await getBalances(tx, userId)
		const payableFrom = spendableFor(balances, fresh.category)
		if (payableFrom < totalCredits)
			throw new HttpError("INSUFFICIENT_CREDIT", `You need ${totalCredits - payableFrom} more to buy this`)

		const created = await tx.orm.public.ShopOrder.create({
			deliveryPreference,
			grantCardCents,
			grantCardMerchantIds: deliveryPreference === ShopDeliveryPreference.GRANT_CARD ? fresh.grantCardMerchantIds : [],
			idempotencyKey: idempotencyKey ?? null,
			itemNameSnapshot: fresh.name,
			quantity,
			shopItemId,
			// Whether this order takes stock off the shelf. The catalogue can change after the order is placed – an item that was unlimited can be given a stock figure – so the reject path cannot work it out from the item's stock later, and has to be told.
			stockDebited: fresh.stock !== null,
			totalCredits,
			unitCostUsd: fresh.costUsd,
			unitCredits: unitPrice,
			userId,
		})
		// Only the buyer's fields come back; `unitCostUsd` is stored for fulfillment but must not leave the server.
		const order = toShopOrderPublic(created)

		// The buyer's note, kept against the order with the buyer as its author. Written here, inside the transaction, so it lands with the order it belongs to: a note that is accepted but not kept is worse than no note at all, because the staff reading the order would have no way to know one was sent.
		if (body) await tx.orm.public.ShopOrderNote.create({ authorId: userId, body, orderId: order.id })

		await debitPurchase(tx, {
			balances,
			name: fresh.name,
			orderId: order.id,
			quantity,
			totalCredits,
			userId,
		})

		if (fresh.stock !== null) await decrementStock(tx, shopItemId, quantity)

		return order
	})
}

/** One order row as writes return it: scalars only, no relations loaded. */
export type ShopOrderRow = Omit<
	Models.public_ShopOrder,
	"grantCards" | "ledgerEntries" | "legacyShopDmOrders" | "notes" | "purchaseLines" | "shopItem" | "user"
>

/**
 * Return everything an order took: its coins, to the pots that paid, and its stock.
 *
 * Shared by a staff rejection and a participant cancellation so the two refund paths cannot drift. The refund is a new positive row per bucket, never an edit to the debit: the ledger is append-only, and the history of an order is part of the record. Each pot is given back exactly what it paid rather than the total as spendable, which would turn a refunded printer order into a laundering step.
 */
async function refundOrder(tx: DbOrTx, order: ShopOrderRow, actorId: string, reason: string): Promise<void> {
	const paid = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.SHOP_PURCHASE, shopOrderId: order.id })
		.groupBy("bucket")
		.aggregate(group => ({ total: group.sum("amount") }))

	for (const row of paid) {
		// Purchases are negative; the refund is its mirror.
		const amount = -(row.total ?? 0)
		if (amount <= 0) continue
		await appendLedgerEntry(tx, {
			amount,
			bucket: row.bucket,
			createdById: actorId,
			kind: LedgerKind.SHOP_REFUND,
			note: `Refund for order #${order.orderNumber}: ${reason}`,
			shopOrderId: order.id,
			userId: order.userId,
		})
	}

	// The stock goes back only if it was taken. The catalogue's stock figure can change after the order was placed – an item that was unlimited can be given a figure – so the order carries the answer rather than the item's stock now. Orders placed before that column existed do not carry it, and are treated as having taken stock, which is what this path always did.
	const stockDebited = order.stockDebited ?? true
	if (stockDebited && order.shopItemId) {
		const restockPlan = tx.raw
			.sql`UPDATE "shop_item" SET "stock" = "stock" + ${order.quantity} WHERE "id" = ${order.shopItemId} AND "stock" IS NOT NULL`
			.affectedCount()
			.build()
		await tx.execute(restockPlan)
	}
}

/**
 * A refund would hand the buyer their coins back while the card they were sent still exists.
 *
 * A live card always blocks it. A cancelled card blocks it only when it was used: the org got the unspent balance back,
 * but the spent part is value the buyer already had, so refunding the order would pay it twice. A card cancelled with
 * nothing spent, or one that never left the site (failed or skipped), is no obstacle.
 */
async function assertShopCardRefundable(tx: DbOrTx, orderId: string): Promise<void> {
	const cards = await tx.orm.public.HcbShopGrantCard.where({ shopOrderId: orderId })
		.select("spentCents", "status")
		.all()
	if (cards.some(card => isLiveShopCard(card.status)))
		throw new HttpError(
			"CONFLICT",
			"A grant card has been issued for this order, so it cannot be refunded. Cancel the card on the fulfilment sheet first",
		)
	const used = cards.find(
		card =>
			(card.status === HcbGrantCardStatus.CANCELED || card.status === HcbGrantCardStatus.RETURNED)
			&& (card.spentCents === null || card.spentCents > 0),
	)
	if (used)
		throw new HttpError(
			"CONFLICT",
			"An earlier grant card for this order was used before it was cancelled, so refunding it would pay the order twice. Resolve it with an admin first",
		)
}

export async function rejectOrder(orderId: string, adminId: string, reason: string): Promise<ShopOrderRow> {
	const target = await db.orm.public.ShopOrder.whereUnique({ id: orderId }).select("userId").first()
	if (!target) throw new HttpError("NOT_FOUND", "Order not found")

	return db.transaction(async tx => {
		await lockUserCredit(tx, target.userId)

		const order = await tx.orm.public.ShopOrder.whereUnique({ id: orderId }).first()
		if (!order) throw new HttpError("NOT_FOUND", "Order not found")
		if (order.status !== ShopOrderStatus.PENDING && order.status !== ShopOrderStatus.ON_HOLD)
			throw new HttpError("CONFLICT", "This order has already been decided")
		// Refunding is a decision about money, and an order's owner deciding their own refund is the same conflict of interest a reviewer has: FULFILL_ORDERS is a large, low-trust group, so a member could buy something and refund themselves at will.
		if (order.userId === adminId) throw new HttpError("FORBIDDEN", "You cannot decide your own order")
		// Once staff have ordered from a vendor or sent the goods, the coins are tied to a real purchase; refunding here would hand the buyer the goods and their coins back. The participant's own cancel refuses at the same line (lib/shop-order). A stage recorded by mistake can be corrected in the fulfilment panel, which is bookkeeping and moves no coins.
		if (order.fulfillmentStage !== ShopFulfillmentStage.UNFULFILLED)
			throw new HttpError(
				"CONFLICT",
				"This order has already been ordered or sent, so it cannot be rejected and refunded",
			)
		await assertShopCardRefundable(tx, orderId)

		// Claim the decision before refunding, conditionally on the stage it was read at: a fulfilment advance
		// that commits first moves the stage, the claim then matches nothing, and the refund never happens. The
		// reverse order (refund, then an unconditional update by id) let a race leave the buyer refunded with the
		// goods in transit. A refund failure still rolls the claim back with the transaction.
		const claimed = await tx.orm.public.ShopOrder.where({ id: orderId })
			.where(row => row.status.in([ShopOrderStatus.PENDING, ShopOrderStatus.ON_HOLD]))
			.where(row => row.fulfillmentStage.eq(ShopFulfillmentStage.UNFULFILLED))
			.updateAndCount({
				lastActorId: adminId,
				rejectedAt: formatDbTimestamp(new Date()),
				rejectionReason: reason,
				status: ShopOrderStatus.REJECTED,
			})
		if (claimed !== 1) throw new HttpError("CONFLICT", "This order has already been decided")

		await refundOrder(tx, order, adminId, reason)

		const updated = await tx.orm.public.ShopOrder.whereUnique({ id: orderId }).first()
		if (!updated) throw new HttpError("NOT_FOUND", "Order not found")
		return updated
	})
}

/**
 * Cancel an order as its owner and refund it.
 *
 * The per-user credit lock is the same one purchases, rejections and fulfilment take, and the conditional update is the second guard: a cancellation that races staff deciding the order leaves exactly one decision and at most one refund. Cancelling does not require the shop to be open – it is a refund, and a closed shop must not trap coins.
 */
export async function cancelOrder(orderId: string, userId: string, reason: string | null): Promise<ShopOrderPublic> {
	const target = await db.orm.public.ShopOrder.where({ id: orderId, userId }).select("userId").first()
	if (!target) throw new HttpError("NOT_FOUND", "Order not found")

	return db.transaction(async tx => {
		await lockUserCredit(tx, userId)

		const order = await tx.orm.public.ShopOrder.whereUnique({ id: orderId }).first()
		if (!order || order.userId !== userId) throw new HttpError("NOT_FOUND", "Order not found")
		if (!canCancelOrder(order))
			throw new HttpError("CONFLICT", cancelBlockedReason(order) ?? "This order can no longer be cancelled")
		await assertShopCardRefundable(tx, orderId)

		await refundOrder(tx, order, userId, reason ?? "cancelled by the participant")

		// Conditional on the stage as read as well as the status, for the same reason `rejectOrder` claims on both:
		// a fulfilment advance committing in between must not leave a cancelled-and-refunded order marked as sent.
		const [updated] = await tx.orm.public.ShopOrder.where({ id: orderId, status: order.status })
			.where(row => row.fulfillmentStage.eq(order.fulfillmentStage))
			.updateAll({
				cancellationReason: reason,
				cancelledAt: formatDbTimestamp(new Date()),
				fulfillmentStage: ShopFulfillmentStage.CANCELLED,
				lastActorId: userId,
				status: ShopOrderStatus.CANCELLED,
			})
		if (!updated) throw new HttpError("CONFLICT", "This order was decided by someone else")
		return toShopOrderPublic(updated)
	})
}

/**
 * The buyer changing how an open order is delivered: shipped to their address, or a grant card for its value.
 *
 * Only while the order is still open and nothing has been ordered from a vendor, the same window as cancelling. Coins do not move, because the price is the same either way. A grant card takes the item's cost and merchant allowlist as they are now, and a switch to shipping clears them. A live card on the order refuses the switch, so a card that may already exist is never left behind an order that now ships.
 */
export async function changeDeliveryPreference(
	orderId: string,
	userId: string,
	deliveryPreference: ShopDeliveryPreference,
): Promise<ShopOrderPublic> {
	const target = await db.orm.public.ShopOrder.where({ id: orderId, userId }).select("userId").first()
	if (!target) throw new HttpError("NOT_FOUND", "Order not found")

	return db.transaction(async tx => {
		await lockUserCredit(tx, userId)

		const order = await tx.orm.public.ShopOrder.whereUnique({ id: orderId }).first()
		if (!order || order.userId !== userId) throw new HttpError("NOT_FOUND", "Order not found")
		if (!canCancelOrder(order))
			throw new HttpError("CONFLICT", "This order is already being fulfilled, so its delivery cannot change")
		if (order.deliveryPreference === deliveryPreference) return toShopOrderPublic(order)

		const cards = await tx.orm.public.HcbShopGrantCard.where({ shopOrderId: orderId }).select("status").all()
		if (cards.some(card => isLiveShopCard(card.status)))
			throw new HttpError("CONFLICT", "A grant card for this order already exists, so its delivery cannot change")

		const item = await tx.orm.public.ShopItem.whereUnique({ id: order.shopItemId })
			.select("grantCardMerchantIds")
			.first()
		// The card is worth the order's own coins, so the change is priced from what the buyer spent, not the item's cost.
		const grantCardCents =
			deliveryPreference === ShopDeliveryPreference.GRANT_CARD ? shopCardTargetCents(order.totalCredits) : null
		if (deliveryPreference === ShopDeliveryPreference.GRANT_CARD && grantCardCents === null)
			throw new HttpError("VALIDATION_FAILED", "This order has no coin value to put on a grant card. Ship it instead.")

		// Conditional on the stage as read as well as the status, for the same reason `cancelOrder` claims on both: a fulfilment advance committing in between must not leave a grant-card order physically ordered underneath it.
		const [updated] = await tx.orm.public.ShopOrder.where({ id: orderId, status: order.status })
			.where(row => row.fulfillmentStage.eq(order.fulfillmentStage))
			.updateAll({
				deliveryPreference,
				grantCardCents,
				grantCardMerchantIds:
					deliveryPreference === ShopDeliveryPreference.GRANT_CARD && item ? item.grantCardMerchantIds : [],
				lastActorId: userId,
			})
		if (!updated) throw new HttpError("CONFLICT", "This order was decided by someone else")
		// Read back through the buyer's field list: the write returns every column, and the encrypted and staff-side ones are not the buyer's to see.
		const fresh = await tx.orm.public.ShopOrder.whereUnique({ id: orderId })
			.select(...shopOrderPublicFields)
			.firstOrThrow()
		return toShopOrderPublic(fresh)
	})
}

/**
 * Mark an order shipped.
 *
 * Serialized against `rejectOrder` on the same per-user credit lock, because a fulfill only reads the order and `rejectOrder` only mutates credit: without a shared lock the two interleave, the refund lands and the goods still ship. The conditional `updateMany` is the second guard, for a decision that landed between the lock being taken and the write.
 */
export async function fulfillOrder(
	orderId: string,
	adminId: string,
	tracking: { number?: string | null; carrier?: string | null },
): Promise<ShopOrderRow> {
	const target = await db.orm.public.ShopOrder.whereUnique({ id: orderId }).select("userId").first()
	if (!target) throw new HttpError("NOT_FOUND", "Order not found")

	return db.transaction(async tx => {
		await lockUserCredit(tx, target.userId)

		const order = await tx.orm.public.ShopOrder.whereUnique({ id: orderId }).first()
		if (!order) throw new HttpError("NOT_FOUND", "Order not found")
		if (order.status === ShopOrderStatus.FULFILLED) throw new HttpError("CONFLICT", "This order is already fulfilled")
		if (order.status === ShopOrderStatus.REJECTED) throw new HttpError("CONFLICT", "This order was rejected")
		if (order.status === ShopOrderStatus.CANCELLED) throw new HttpError("CONFLICT", "This order was cancelled")
		// A card that is pending, issued or awaiting a check has taken the order's value. It is paid by card, so it cannot also be shipped. A card's own path marks the order fulfilled when it lands.
		const cards = await tx.orm.public.HcbShopGrantCard.where({ shopOrderId: orderId }).select("status").all()
		if (cards.some(card => isLiveShopCard(card.status)))
			throw new HttpError("CONFLICT", "This order is being paid by grant card, so it cannot also be shipped")
		// A penalty or a fraud flag that lands after the purchase still stops the goods: the order was placed while the account was in good standing, but fulfilling it now would ship money to an account under review. The purchase path checks the same gate.
		await assertPayoutAllowed(tx, order.userId)

		const claimed = await tx.orm.public.ShopOrder.where({ id: orderId, status: order.status }).updateAndCount({
			fulfilledAt: formatDbTimestamp(new Date()),
			lastActorId: adminId,
			status: ShopOrderStatus.FULFILLED,
			trackingCarrier: tracking.carrier ?? null,
			trackingNumber: tracking.number ?? null,
		})
		if (claimed !== 1) throw new HttpError("CONFLICT", "This order was decided by someone else")

		return tx.orm.public.ShopOrder.whereUnique({ id: orderId }).firstOrThrow()
	})
}
