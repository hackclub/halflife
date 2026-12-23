import { AuditAction } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { decodeCursor, pageResult, paginationQuery } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { getShopAccess } from "@/lib/program"
import { logGateAudit, mustFound } from "@/lib/rpc/router-helpers"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"
import {
	cancelOrderSchema,
	changeDeliveryPreferenceSchema,
	purchaseSchema,
	shopRegionPreferenceSchema,
} from "@/lib/schemas/shop"
import {
	cancelOrder,
	changeDeliveryPreference,
	getShopItemsFor,
	purchase,
	type ShopOrderPublic,
	shopOrderPublicFields,
	toShopOrderPublic,
} from "@/lib/shop"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The participant shop: catalogue read, orders list, purchase, cancel, delivery change and region preference.
 *
 * The writes are the migration; the two reads keep their routes' exact behaviour for parity with the PII probe (the pages themselves read the same library functions server-side). Order timestamps leave as ISO strings in the handlers, as they did over JSON – the library still returns `Date`s to its server-side callers.
 *
 * Deliberate non-gates are preserved: cancelling, changing delivery and setting a region do not check the shop is open (a refund must not be held hostage by shop hours), and suspended makers can still read but not buy.
 */

function wireOrder(order: ShopOrderPublic): Omit<
	ShopOrderPublic,
	"cancelledAt" | "fulfilledAt" | "fulfillmentUpdatedAt" | "grantCardIssuedAt" | "heldAt" | "placedAt" | "rejectedAt"
> & {
	cancelledAt: string | null
	fulfilledAt: string | null
	fulfillmentUpdatedAt: string | null
	grantCardIssuedAt: string | null
	heldAt: string | null
	placedAt: string
	rejectedAt: string | null
} {
	return {
		...order,
		cancelledAt: order.cancelledAt?.toISOString() ?? null,
		fulfilledAt: order.fulfilledAt?.toISOString() ?? null,
		fulfillmentUpdatedAt: order.fulfillmentUpdatedAt?.toISOString() ?? null,
		grantCardIssuedAt: order.grantCardIssuedAt?.toISOString() ?? null,
		heldAt: order.heldAt?.toISOString() ?? null,
		placedAt: order.placedAt.toISOString(),
		rejectedAt: order.rejectedAt?.toISOString() ?? null,
	}
}

export const shopRouter = {
	/**
	 * Cancel one of your own orders.
	 *
	 * Deliberately not gated on the shop being open: a refund must not be held hostage by shop hours.
	 */
	cancelOrder: writeProcedure.input(cancelOrderSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const order = await cancelOrder(input.id, context.gate.user.id, input.reason ?? null)

		await logGateAudit(context.gate, {
			action: AuditAction.USER_CANCEL_ORDER,
			metadata: {
				orderNumber: order.orderNumber,
				reason: input.reason ?? null,
				refunded: order.totalCredits,
			},
			targetId: order.id,
			targetType: "ShopOrder",
		})

		return { order: wireOrder(order) }
	}),

	/**
	 * Change how your own open order is delivered.
	 *
	 * Ownership, the open-order window and the grant card amount all live in `changeDeliveryPreference`, under the same per-user credit lock the purchase and cancel take.
	 */
	changeDelivery: writeProcedure
		.input(changeDeliveryPreferenceSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => ({
			order: wireOrder(await changeDeliveryPreference(input.id, context.gate.user.id, input.deliveryPreference)),
		})),

	/**
	 * Buy something.
	 *
	 * The idempotency key is the caller's purchase intent, reused across retries so a retried call resolves to the order it already made instead of charging twice. The audit is written on every landed call, replay included, as the route did.
	 */
	createOrder: writeProcedure.input(purchaseSchema).handler(async ({ context, input }) => {
		const order = await purchase(
			context.gate.user.id,
			input.shopItemId,
			input.quantity,
			input.deliveryPreference,
			input.idempotencyKey,
			input.note ?? null,
		)

		await logGateAudit(context.gate, {
			action: AuditAction.USER_PLACE_ORDER,
			metadata: {
				deliveryPreference: order.deliveryPreference,
				quantity: order.quantity,
				shopItemId: input.shopItemId,
				totalCredits: order.totalCredits,
			},
			targetId: order.id,
			targetType: "ShopOrder",
		})

		return { order: wireOrder(order) }
	}),

	/** The catalogue as this participant sees it: region pricing, affordability, and whether the shop is open to them. */
	listItems: sessionProcedure.handler(async ({ context }) => {
		const [{ items, balances, regions, regionId }, access] = await Promise.all([
			getShopItemsFor(context.gate.user.id),
			getShopAccess(context.gate.user.id),
		])

		return {
			access: {
				...access,
				closesAt: access.closesAt?.toISOString() ?? null,
				graceUntil: access.graceUntil?.toISOString() ?? null,
			},
			balances,
			items,
			regionId,
			regions,
		}
	}),

	/** Your orders, newest first, one cursor page back. */
	listOrders: sessionProcedure.input(paginationQuery).handler(async ({ context, input }) => {
		// Newest first, with the id as the tiebreaker, so a page boundary never drops an order or hands one out twice.
		const filtered = db.orm.public.ShopOrder.where({ userId: context.gate.user.id }).orderBy([
			order => order.placedAt.desc(),
			order => order.id.desc(),
		])
		// Only this procedure reads this list, so a cursor that is not one of ours is a bad request rather than a page to fall back to.
		const position = input.cursor === undefined ? null : decodeCursor(input.cursor)
		const rows = await (position?.at
			? filtered.cursor({ id: position.id, placedAt: formatDbTimestamp(position.at) })
			: filtered
		)
			.limit(input.limit + 1)
			// The buyer's own view of the order, shared with the purchase response so the two cannot drift.
			.select(...shopOrderPublicFields)
			.all()
		const page = pageResult(rows, input.limit, {
			at: row => parseDbTimestamp(row.placedAt),
			column: "placedAt",
			direction: "desc",
		})
		const cards =
			page.items.length === 0
				? []
				: await db.orm.public.HcbShopGrantCard.where(card => card.shopOrderId.in(page.items.map(row => row.id)))
						// Oldest first, so the latest attempt is the one the map keeps.
						.orderBy([card => card.createdAt.asc(), card => card.id.asc()])
						.select("hcbCardGrantId", "issuedAt", "shopOrderId", "status")
						.all()
		const byOrder = new Map(cards.map(card => [card.shopOrderId, card] as const))
		return {
			items: page.items.map(row => wireOrder(toShopOrderPublic(row, byOrder.get(row.id) ?? null))),
			nextCursor: page.nextCursor,
		}
	}),

	/**
	 * Which region's prices a participant's shop shows. Null is base pricing; a region id that is unknown or deactivated is refused, so a saved preference can never point at prices that do not exist.
	 */
	setRegion: writeProcedure.input(shopRegionPreferenceSchema).handler(async ({ context, input }) => {
		if (input.regionId !== null) {
			const region = mustFound(
				await db.orm.public.ShopRegion.whereUnique({ id: input.regionId }).select("active").first(),
				"Region not found",
			)
			if (!region.active) throw new HttpError("CONFLICT", "That region is not available right now")
		}

		await db.orm.public.User.where({ id: context.gate.user.id }).updateFirst({ shopRegionId: input.regionId })

		return { regionId: input.regionId }
	}),
}
