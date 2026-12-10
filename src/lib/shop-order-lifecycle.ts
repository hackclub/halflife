import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { appendLedgerEntry, lockUserCredit } from "@/lib/currency"
import {
	HcbGrantCardStatus,
	LedgerKind,
	ShopDeliveryPreference,
	ShopFulfillmentStage,
	ShopOrderStatus,
} from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { assertPayoutAllowed } from "@/lib/moderation"
import db, { type DbOrTx } from "@/lib/prisma8"
import { shopCardTargetCents } from "@/lib/shop-grant-card-topup-policy"
import { canCancelOrder, cancelBlockedReason, isLiveShopCard } from "@/lib/shop-order"
import { type ShopOrderPublic, shopOrderPublicFields, toShopOrderPublic } from "@/lib/shop-order-views"
import { formatDbTimestamp } from "@/lib/time"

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
