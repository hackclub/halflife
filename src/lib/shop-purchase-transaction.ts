import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { THEMES_REQUIRED_FOR_PRINTER } from "@/lib/config/program"
import { appendLedgerEntry, type Balances, getBalances, lockUserCredit, spendableFor } from "@/lib/currency"
import {
	CoinBucket,
	LedgerKind,
	PhaseStatus,
	ShopDeliveryPreference,
	ShopItemCategory,
	ShopOrderStatus,
} from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isIdentityVerified } from "@/lib/hca-profile"
import { assertPayoutAllowed } from "@/lib/moderation"
import { getPrinterQualification } from "@/lib/printer"
import db, { type DbOrTx } from "@/lib/prisma8"
import { getShopAccess, SHOP_CLOSED_MESSAGE, shopGraceAccess } from "@/lib/program"
import { sanitize } from "@/lib/sanitize"
import { shopCardTargetCents } from "@/lib/shop-grant-card-topup-policy"
import { type ShopOrderPublic, shopOrderPublicFields, toShopOrderPublic } from "@/lib/shop-order-views"
import { parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * The order a retried purchase already made, if there is one. Read ahead of the shop, item and qualification gates as well as inside the transaction: a retry after the shop has closed, or the item has been retired, must still get back the order whose coins were spent. A key whose order was refused afterwards is not a success to hand back, and neither is one placed with another delivery choice: the buyer would be told their new choice went through.
 */
async function replayPurchase(
	conn: DbOrTx,
	userId: string,
	idempotencyKey: string,
	deliveryPreference: ShopDeliveryPreference,
): Promise<ShopOrderPublic | null> {
	const existing = await conn.orm.public.ShopOrder.where({ idempotencyKey, userId })
		.select(...shopOrderPublicFields)
		.first()
	if (!existing) return null
	if (existing.status === ShopOrderStatus.REJECTED || existing.status === ShopOrderStatus.CANCELLED)
		throw new HttpError("CONFLICT", "That order has already been rejected or cancelled")
	if (existing.deliveryPreference !== deliveryPreference)
		throw new HttpError(
			"CONFLICT",
			`This already went through as order #${existing.orderNumber}, with the other delivery choice. Change its delivery on your orders page`,
		)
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
		const replay = await replayPurchase(db, userId, idempotencyKey, deliveryPreference)
		if (replay) return replay
	}

	const access = await getShopAccess(userId)
	if (!access.open) throw new HttpError("SHOP_CLOSED", SHOP_CLOSED_MESSAGE)

	// The fraud flag blocks spending like it blocks submitting: flagged accounts cannot move credit or receive shipments until an admin clears them. Read fresh here, and re-checked under the credit lock below, so a flag set mid-purchase still stops it.
	const flagged = await db.orm.public.User.whereUnique({ id: userId }).select("fraudFlagged").first()
	if (flagged?.fraudFlagged) throw new HttpError("FORBIDDEN", "Your account is under review. Reach out in Slack.")

	// Spending is where identity is asked for. It used to be asked at submit, which turned the last step of a finished week into a wall for anyone who had not got round to verifying – and the shop is the one thing money and a shipping address are actually behind. Checked before the transaction rather than inside it: it is the buyer's own state, read fresh, and nothing concurrent here can undo it.
	if (!(await isIdentityVerified(userId)))
		throw new HttpError(
			"NOT_VERIFIED",
			"Identity verification is required to buy things. Verify at auth.hackclub.com – if it keeps failing, open a ticket in #half-life-help.",
		)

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
			const replay = await replayPurchase(tx, userId, idempotencyKey, deliveryPreference)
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
