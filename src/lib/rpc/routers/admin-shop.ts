import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { AuditAction, type AuditInput } from "@/lib/audit"
import { ShopFulfillmentStage, ShopOrderStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import {
	createGrantCardMerchant,
	setGrantCardMerchantArchived,
	setItemMerchants,
	updateGrantCardMerchant,
} from "@/lib/grant-card-merchant-admin"
import { dollars } from "@/lib/money"
import { assertNotOwn } from "@/lib/own-work"
import { Permission } from "@/lib/permissions"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { previewPrizeCardTopUp, topUpPrizeCard } from "@/lib/prize-card-topup"
import { FULFILLMENT_ORDER_STATUSES, fulfillmentStageOf } from "@/lib/queries/fulfillment"
import { logGateAudit, mustFound } from "@/lib/rpc/router-helpers"
import { permissionProcedure, type RpcGate, writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import {
	grantCardMerchantSchema,
	grantCardMerchantUpdateSchema,
	itemRegionPriceSchema,
	orderDecisionSchema,
	orderFulfillmentSchema,
	shopGrantCardBatchSchema,
	shopItemSchema,
	shopItemUpdateSchema,
	shopPurchaseSchema,
	shopPurchaseUpdateSchema,
	shopRegionSchema,
	shopRegionUpdateSchema,
	shopVendorSchema,
	shopVendorUpdateSchema,
} from "@/lib/schemas/admin"
import { cuid, idInput } from "@/lib/schemas/common"
import { fulfillOrder, getStaffOrder, rejectOrder } from "@/lib/shop"
import { sendShopGrantCardBatch } from "@/lib/shop-grant-card-batch"
import { releaseShopGrantCardLock } from "@/lib/shop-grant-card-lock"
import { runShopGrantCardTopUps, settleStuckTopUp } from "@/lib/shop-grant-card-topup"
import { cancelShopGrantCard, issueShopGrantCard, reconcileShopGrantCard } from "@/lib/shop-grant-cards"
import { createShopPurchase, listPurchasesForOrder, updateShopPurchase } from "@/lib/shop-purchase-admin"
import { createShopVendor, setShopVendorArchived, updateShopVendor } from "@/lib/shop-vendor-admin"
import { formatDbTimestamp } from "@/lib/time"

/**
 * The shop admin console: catalogue, regions, merchants, vendors, purchases, order decisions and fulfilment, and the grant-card sending machinery.
 *
 * This is a different domain from the participant `shop` router despite the shared noun – different guards (MANAGE_SHOP for the catalogue, FULFILL_ORDERS for fulfilment), different schemas, and the HCB batch here is the per-item merchant-allowlist send, not the prize fingerprint batches in `admin.grantCards`.
 *
 * The CSV item import stays REST deliberately: its per-line problem contract (`details.problems`) is bespoke to that one form. Caller-less reads (catalogue/region/merchant/vendor lists, the orders list the PII probe hits) also stay REST – the server pages read the same libraries directly.
 */

const manageShop = writePermissionProcedure(Permission.MANAGE_SHOP)
const fulfillWrite = writePermissionProcedure(Permission.FULFILL_ORDERS)
const fulfillRead = permissionProcedure(Permission.FULFILL_ORDERS)
const manageCredit = writePermissionProcedure(Permission.MANAGE_CREDIT)
const manageCreditRead = permissionProcedure(Permission.MANAGE_CREDIT)

/** An order as it stood when staff pressed the button, and who pressed it. */
interface OrderDecisionContext {
	before: { holdReason: string | null; status: ShopOrderStatus }
	gate: RpcGate
	id: string
}

type OrderDecisionBody = z.infer<typeof orderDecisionSchema>

function auditDecision(
	{ gate, id }: OrderDecisionContext,
	action: AuditAction,
	metadata: AuditInput["metadata"],
): Promise<void> {
	return logGateAudit(gate, { action, metadata, targetId: id, targetType: "ShopOrder" })
}

/** Change an order only while it is still in `status`, so a decision made since the page loaded is never overwritten. */
async function updateWhile(
	{ before, gate, id }: OrderDecisionContext,
	status: ShopOrderStatus,
	refusal: string,
	data: { heldAt?: string | null; holdReason: string | null; status?: ShopOrderStatus },
): Promise<void> {
	if (before.status !== status) throw new HttpError("CONFLICT", refusal)
	const updated = await db.orm.public.ShopOrder.where({ id, status }).updateAndCount({
		...data,
		lastActorId: gate.user.id,
	})
	if (updated !== 1) throw new HttpError("CONFLICT", "This order was decided by someone else")
}

async function fulfill(
	order: OrderDecisionContext,
	tracking: { trackingCarrier?: string; trackingNumber?: string },
): Promise<void> {
	const { status } = await fulfillOrder(order.id, order.gate.user.id, {
		carrier: tracking.trackingCarrier ? sanitize(tracking.trackingCarrier) : null,
		number: tracking.trackingNumber ? sanitize(tracking.trackingNumber) : null,
	})
	await auditDecision(order, AuditAction.ADMIN_FULFILL_ORDER, {
		after: { status },
		before: { status: order.before.status },
	})
}

async function reject(order: OrderDecisionContext, reason: string): Promise<void> {
	const { status, totalCredits } = await rejectOrder(order.id, order.gate.user.id, sanitize(reason))
	await auditDecision(order, AuditAction.ADMIN_REJECT_ORDER, {
		after: { status },
		before: { status: order.before.status },
		reason,
		refunded: totalCredits,
	})
}

async function changeHoldReason(order: OrderDecisionContext, reason: string): Promise<void> {
	const holdReason = sanitize(reason)
	await updateWhile(order, ShopOrderStatus.ON_HOLD, "Only an order on hold has a hold reason to change", { holdReason })
	await auditDecision(order, AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT, {
		after: { holdReason },
		before: { holdReason: order.before.holdReason },
		reason: "Hold reason changed",
	})
}

async function releaseHold(order: OrderDecisionContext): Promise<void> {
	await updateWhile(order, ShopOrderStatus.ON_HOLD, "Only an order on hold can be released", {
		heldAt: null,
		holdReason: null,
		status: ShopOrderStatus.PENDING,
	})
	await auditDecision(order, AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT, {
		after: { holdReason: null, status: ShopOrderStatus.PENDING },
		before: { holdReason: order.before.holdReason, status: order.before.status },
		reason: "Hold released",
	})
}

/** Records no audit row, on purpose. */
const hold = (order: OrderDecisionContext, reason: string): Promise<void> =>
	updateWhile(order, ShopOrderStatus.PENDING, "Only a pending order can be put on hold", {
		heldAt: formatDbTimestamp(new Date()),
		holdReason: sanitize(reason),
		status: ShopOrderStatus.ON_HOLD,
	})

function decide(order: OrderDecisionContext, body: OrderDecisionBody): Promise<void> {
	switch (body.action) {
		case "FULFILL":
			return fulfill(order, body)
		case "REJECT":
			return reject(order, body.reason)
		case "UPDATE_HOLD":
			return changeHoldReason(order, body.reason)
		case "RELEASE_HOLD":
			return releaseHold(order)
		case "HOLD":
			return hold(order, body.reason)
	}
}

/** A prize-card top-up names the card by its id, or by the number of the order it was issued for. */
const prizeTopUpInput = z
	.object({
		amountCents: z.number().int().min(1).max(100_000),
		cardId: cuid.optional(),
		orderNumber: z.number().int().positive().optional(),
	})
	.strict()

export const adminShopRouter = {
	/** Cancel a live shop card grant and return its remaining balance to the organisation. */
	cancelShopGrantCard: fulfillWrite.input(idInput).handler(async ({ context, input }) => ({
		card: await cancelShopGrantCard(input.id, context.gate.user),
	})),

	/**
	 * Create a shop item with its grant-card merchant links, in one transaction.
	 */
	createItem: manageShop.input(shopItemSchema).handler(async ({ context, input }) => {
		const existing = await db.orm.public.ShopItem.whereUnique({ id: input.id }).select("id").first()
		if (existing) throw new HttpError("CONFLICT", "An item with that id already exists")

		const { grantCardMerchants, ...fields } = input
		// The existence check above is a courtesy for the common case; the unique constraint is the race-proof one, so its violation reads as the same conflict instead of a 500.
		const item = await db
			.transaction(async tx => {
				const created = await tx.orm.public.ShopItem.create({
					...fields,
					costUsd: dollars(fields.costUsd ?? null),
					description: sanitize(fields.description),
					imageUrl: fields.imageUrl ?? null,
					name: sanitize(fields.name),
				})
				await setItemMerchants(tx, created.id, grantCardMerchants)
				return tx.orm.public.ShopItem.whereUnique({ id: created.id }).first()
			})
			.catch((err: unknown) => {
				if (isUniqueViolation(err)) throw new HttpError("CONFLICT", "An item with that id already exists")
				throw err
			})
		if (!item) throw new HttpError("NOT_FOUND", "Item not found")

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_CREATE_SHOP_ITEM,
			metadata: {
				after: {
					costUsd: item.costUsd,
					grantCardMerchantIds: [...item.grantCardMerchantIds],
					name: item.name,
					priceCredits: item.priceCredits,
				},
			},
			targetId: item.id,
			targetType: "ShopItem",
		})

		return { item }
	}),

	/** Create a grant card merchant (an HCB merchant a card may be locked to). */
	createMerchant: manageShop.input(grantCardMerchantSchema).handler(async ({ context, input }) => ({
		merchant: await createGrantCardMerchant(
			{ merchantIds: input.merchantIds, name: input.name, sourceNote: input.sourceNote },
			context.gate.user,
		),
	})),

	/**
	 * Record a purchase from a vendor, and the shop orders it covers.
	 */
	createPurchase: fulfillWrite.input(shopPurchaseSchema).handler(async ({ context, input }) => ({
		purchase: await createShopPurchase(input, context.gate.user),
	})),

	/** Create a shop region. */
	createRegion: manageShop.input(shopRegionSchema).handler(async ({ context, input }) => {
		const existing = await db.orm.public.ShopRegion.whereUnique({ id: input.id }).select("id").first()
		if (existing) throw new HttpError("CONFLICT", "A region with that id already exists")

		const region = await db.orm.public.ShopRegion.create({ ...input }).catch((err: unknown) => {
			if (isUniqueViolation(err)) throw new HttpError("CONFLICT", "A region with that id already exists")
			throw err
		})

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_CREATE_SHOP_REGION,
			metadata: { after: { name: region.name } },
			targetId: region.id,
			targetType: "ShopRegion",
		})

		return { region }
	}),

	/** Create a shop vendor. */
	createVendor: manageShop.input(shopVendorSchema).handler(async ({ context, input }) => ({
		vendor: await createShopVendor(input, context.gate.user),
	})),

	/**
	 * Decide an order: fulfil it, reject it with a refund, hold it, change a hold's reason, or release the hold. HOLD deliberately records no audit, as the route did not.
	 */
	decideOrder: fulfillWrite
		.meta(
			mcp.tool({
				description:
					"Decide a shop order by id: FULFILL it, REJECT it with a refund, HOLD a pending one, UPDATE_HOLD to change a held order's reason, or RELEASE_HOLD to put a held order back to pending and clear its reason.",
			}),
		)
		.input(idInput.and(orderDecisionSchema))
		.handler(async ({ context, input }) => {
			const { id, ...body } = input

			const before = mustFound(
				await db.orm.public.ShopOrder.whereUnique({ id }).select("holdReason", "status", "userId").first(),
				"Order not found",
			)
			assertNotOwn(before.userId, context.gate.user.id, "You cannot decide your own order")

			await decide({ before, gate: context.gate, id }, body)
			return { order: await getStaffOrder(id) }
		}),

	/** Issue the HCB card grant this order asked for instead of shipping. One order, one card. */
	issueOrderGrantCard: fulfillWrite.input(idInput).handler(async ({ context, input }) => ({
		card: await issueShopGrantCard(input.id, context.gate.user),
	})),

	/** Every vendor purchase that covers one shop order. */
	listOrderPurchases: fulfillRead.input(idInput).handler(async ({ input }) => ({
		purchases: await listPurchasesForOrder(input.id),
	})),

	/** The vendors a purchase can be made from: the active ones, by name. */
	listVendorOptions: fulfillRead.handler(async () => {
		const vendors = await db.orm.public.ShopVendor.where(vendor => vendor.archivedAt.isNull())
			.orderBy(vendor => vendor.name.asc())
			.select("id", "name")
			.all()
		return { vendors }
	}),

	/**
	 * What topping one prize card up would cost, read fresh from HCB. Nothing is sent. The card is named by its id or by its order's number.
	 */
	previewPrizeCardTopUp: manageCreditRead
		.meta(
			mcp.tool({
				description:
					"What topping a prize card up by amountCents would cost, read fresh from HCB. The card is named by cardId or orderNumber (the shop order it was bought for). Nothing is sent.",
			}),
		)
		.input(prizeTopUpInput)
		.handler(({ input }) => previewPrizeCardTopUp(input, input.amountCents)),

	/** Check an ambiguous, failed or abandoned shop card attempt against HCB. */
	reconcileShopGrantCard: fulfillWrite.input(idInput).handler(async ({ context, input }) => ({
		card: await reconcileShopGrantCard(input.id, context.gate.user),
	})),

	/** Release one prize card from its item's merchant list. Only that card changes; the item and its other cards keep their list. */
	releaseShopGrantCardLock: fulfillWrite
		.input(idInput)
		.handler(({ context, input }) => releaseShopGrantCardLock(input.id, context.gate.user)),

	/** Retire an item, never delete it: orders reference it forever. */
	retireItem: manageShop.input(idInput).handler(async ({ context, input }) => {
		const before = mustFound(await db.orm.public.ShopItem.whereUnique({ id: input.id }).first(), "Item not found")

		const item = mustFound(
			await db.orm.public.ShopItem.where({ id: input.id }).updateFirst({ active: false }),
			"Item not found",
		)

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_RETIRE_SHOP_ITEM,
			metadata: { after: { active: false }, before: { active: before.active } },
			targetId: input.id,
			targetType: "ShopItem",
		})

		return { item }
	}),

	/** Top prize cards up to the coins their orders spent, by hand. `dryRun` returns the plan without sending anything. */
	runGrantCardTopUps: fulfillWrite
		.input(z.object({ dryRun: z.boolean().default(false) }).strict())
		.handler(({ context, input }) => runShopGrantCardTopUps({ actor: context.gate.user, dryRun: input.dryRun })),

	/** Send one item's waiting grant cards in a batch. Each card still goes through the single-order issue. */
	sendGrantCardBatch: fulfillWrite
		.input(shopGrantCardBatchSchema)
		.output(
			z.object({
				outcomes: z.array(
					z.object({
						error: z.string().nullable(),
						orderId: z.string(),
						orderNumber: z.number(),
						sent: z.boolean(),
					}),
				),
			}),
		)
		.handler(async ({ context, input }) => ({
			outcomes: await sendShopGrantCardBatch(input, context.gate.user),
		})),

	/**
	 * Set (or clear, with null) one region's coin price for one shop item.
	 */
	setItemRegionPrice: manageShop
		.input(itemRegionPriceSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, priceCredits, regionId } = input

			const [item, region] = await Promise.all([
				db.orm.public.ShopItem.whereUnique({ id }).select("id", "priceCredits").first(),
				db.orm.public.ShopRegion.whereUnique({ id: regionId }).select("id", "name").first(),
			])
			if (!item) throw new HttpError("NOT_FOUND", "Item not found")
			if (!region) throw new HttpError("NOT_FOUND", "Region not found")

			const before = await db.orm.public.ShopItemRegionPrice.where({ regionId, shopItemId: id })
				.select("priceCredits")
				.first()

			if (priceCredits === null)
				await db.orm.public.ShopItemRegionPrice.where({ regionId, shopItemId: id }).deleteAndCount()
			else
				try {
					await db.orm.public.ShopItemRegionPrice.create({ priceCredits, regionId, shopItemId: id })
				} catch (err) {
					if (!isUniqueViolation(err)) throw err
					await db.orm.public.ShopItemRegionPrice.where({ regionId, shopItemId: id }).updateFirst({ priceCredits })
				}

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_SET_REGION_PRICE,
				metadata: {
					after: priceCredits ?? item.priceCredits,
					before: before?.priceCredits ?? item.priceCredits,
					regionId,
				},
				targetId: id,
				targetType: "ShopItem",
			})

			return { priceCredits }
		}),

	/** Say whether a top-up that has no recorded outcome landed on HCB. */
	settleTopUp: fulfillWrite
		.input(z.object({ id: cuid, landed: z.boolean() }).strict())
		.handler(async ({ context, input }) => {
			await settleStuckTopUp(input.id, input.landed, context.gate.user)
			return { settled: true }
		}),

	/**
	 * Top up one prize card by amountCents. Unlike a design card, every dollar costs the maker a coin, rounded up, so a top-up never lands for free.
	 */
	topUpPrizeCard: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Top up a prize card (a shop order bought with coins) by amountCents, naming it by cardId or orderNumber. The maker is charged a coin per dollar, rounded up, every time, whatever the card already holds. Preview with previewPrizeCardTopUp first.",
			}),
		)
		.input(prizeTopUpInput)
		.handler(({ context, input }) =>
			topUpPrizeCard(input, input.amountCents, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/**
	 * Mark how an order ships and how far it has got. Bookkeeping only: it moves no coins and does not touch the order's approve/reject status.
	 */
	updateFulfillment: fulfillWrite
		.input(orderFulfillmentSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...body } = input

			const before = await db.orm.public.ShopOrder.whereUnique({ id })
				.select("fulfillmentMethod", "fulfillmentStage", "status", "userId")
				.first()
			if (!before) throw new HttpError("NOT_FOUND", "Order not found")
			// Moving the stage back reopens the buyer's own cancel and refund, so the buyer may not move it.
			assertNotOwn(before.userId, context.gate.user.id, "You cannot change the fulfilment of your own order")
			if (!FULFILLMENT_ORDER_STATUSES.includes(before.status))
				throw new HttpError("CONFLICT", "This order was rejected")
			if (
				before.status === ShopOrderStatus.CANCELLED
				&& body.stage !== undefined
				&& body.stage !== ShopFulfillmentStage.CANCELLED
			)
				throw new HttpError("CONFLICT", "The participant cancelled this order")
			if (before.status !== ShopOrderStatus.CANCELLED && body.stage === ShopFulfillmentStage.CANCELLED)
				throw new HttpError("VALIDATION_FAILED", "Use Reject and refund to cancel an order")

			const updated = await db.orm.public.ShopOrder.where({ id, status: before.status }).updateAndCount({
				...(body.method === undefined ? {} : { fulfillmentMethod: body.method }),
				...(body.stage === undefined ? {} : { fulfillmentStage: body.stage }),
				fulfillmentUpdatedAt: formatDbTimestamp(new Date()),
				lastActorId: context.gate.user.id,
			})
			if (updated !== 1) throw new HttpError("CONFLICT", "This order was decided by someone else")

			const order = await db.orm.public.ShopOrder.whereUnique({ id })
				.select("fulfillmentMethod", "fulfillmentStage", "id", "status")
				.firstOrThrow()

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT,
				metadata: {
					after: { method: order.fulfillmentMethod, stage: fulfillmentStageOf(order) },
					before: { method: before.fulfillmentMethod, stage: fulfillmentStageOf(before) },
				},
				targetId: id,
				targetType: "ShopOrder",
			})

			return { order }
		}),

	/**
	 * Edit a shop item. The audit row carries everything the edit form can change, because category and gating decide who can buy it and with which coins.
	 */
	updateItem: manageShop.input(shopItemUpdateSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { id, ...data } = input

		const before = mustFound(await db.orm.public.ShopItem.whereUnique({ id }).first(), "Item not found")

		const { grantCardMerchants, ...fields } = data
		const item = await db.transaction(async tx => {
			const updated = await tx.orm.public.ShopItem.where({ id }).updateFirst({
				...fields,
				...(fields.name === undefined ? {} : { name: sanitize(fields.name) }),
				...(fields.description === undefined ? {} : { description: sanitize(fields.description) }),
				...(fields.costUsd === undefined ? {} : { costUsd: dollars(fields.costUsd) }),
			})
			if (!updated) return null
			if (grantCardMerchants !== undefined) await setItemMerchants(tx, id, grantCardMerchants)
			return tx.orm.public.ShopItem.whereUnique({ id }).first()
		})
		if (!item) throw new HttpError("NOT_FOUND", "Item not found")

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_UPDATE_SHOP_ITEM,
			metadata: {
				after: {
					active: item.active,
					category: item.category,
					costUsd: item.costUsd,
					grantCardMerchantIds: [...item.grantCardMerchantIds],
					imageUrl: item.imageUrl,
					maxPerUser: item.maxPerUser,
					name: item.name,
					priceCredits: item.priceCredits,
					requiresPrinterQualified: item.requiresPrinterQualified,
					sortOrder: item.sortOrder,
					stock: item.stock,
				},
				before: {
					active: before.active,
					category: before.category,
					costUsd: before.costUsd,
					grantCardMerchantIds: [...before.grantCardMerchantIds],
					imageUrl: before.imageUrl,
					maxPerUser: before.maxPerUser,
					name: before.name,
					priceCredits: before.priceCredits,
					requiresPrinterQualified: before.requiresPrinterQualified,
					sortOrder: before.sortOrder,
					stock: before.stock,
				},
			},
			targetId: id,
			targetType: "ShopItem",
		})

		return { item }
	}),

	/** Edit a merchant, or archive and restore it with `archived`. */
	updateMerchant: manageShop
		.input(grantCardMerchantUpdateSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { archived, id, ...fields } = input
			if (archived !== undefined) await setGrantCardMerchantArchived(id, archived, context.gate.user)
			if (Object.keys(fields).length > 0) await updateGrantCardMerchant(id, fields, context.gate.user)
			return { archived: archived ?? null }
		}),

	/** Edit a purchase. Only the fields sent change. */
	updatePurchase: fulfillWrite
		.input(shopPurchaseUpdateSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...data } = input
			return { purchase: await updateShopPurchase(id, data, context.gate.user) }
		}),

	/** Edit a region. */
	updateRegion: manageShop.input(shopRegionUpdateSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { id, ...data } = input

		const before = mustFound(await db.orm.public.ShopRegion.whereUnique({ id }).first(), "Region not found")

		const region = mustFound(await db.orm.public.ShopRegion.where({ id }).updateFirst(data), "Region not found")

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_UPDATE_SHOP_REGION,
			metadata: {
				after: { active: region.active, name: region.name, sortOrder: region.sortOrder },
				before: { active: before.active, name: before.name, sortOrder: before.sortOrder },
			},
			targetId: id,
			targetType: "ShopRegion",
		})

		return { region }
	}),

	/** Edit a vendor, or archive and restore it with `archived`. */
	updateVendor: manageShop.input(shopVendorUpdateSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { archived, id, ...fields } = input
		if (archived !== undefined) await setShopVendorArchived(id, archived, context.gate.user)
		if (Object.keys(fields).length > 0) await updateShopVendor(id, fields, context.gate.user)
		return { archived: archived ?? null }
	}),
}
