import "server-only"
import type { z } from "zod"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import db, { type DbOrTx } from "@/lib/prisma8"
import type { shopPurchaseSchema, shopPurchaseUpdateSchema } from "@/lib/schemas/admin"
import { advancedStage, orderCanAdvance, stageForPurchaseStatus } from "@/lib/shop-purchase-stage"
import { costPairIsValid, purchaseDayToDbTimestamp } from "@/lib/shop-purchases"
import { isVendorArchived } from "@/lib/shop-vendors"
import { formatDbTimestamp } from "@/lib/time"

interface Actor {
	email: string | null
	id: string | null
}

export type ShopPurchaseInput = z.infer<typeof shopPurchaseSchema>
export type ShopPurchaseUpdate = z.infer<typeof shopPurchaseUpdateSchema>

interface Line {
	quantity: number
	shopOrderId: string
}

/** A date from the form, as the database stores it. An impossible day is a validation error, not a silent shift. */
function dayOrThrow(day: string | null): string | null {
	if (day === null) return null
	const stored = purchaseDayToDbTimestamp(day)
	if (stored === null) throw new HttpError("VALIDATION_FAILED", `${day} is not a real date`)
	return stored
}

/** An empty vendor link is no link at all. */
const linkOrNull = (url: string | null | undefined): string | null | undefined => (url === "" ? null : url)

/** Every order a purchase names must exist. */
async function assertOrdersExist(tx: DbOrTx, lines: readonly Line[]) {
	const ids = [...new Set(lines.map(line => line.shopOrderId))]
	const found = await tx.orm.public.ShopOrder.where(order => order.id.in(ids))
		.select("id")
		.all()
	if (found.length !== ids.length)
		throw new HttpError("VALIDATION_FAILED", "One of those orders no longer exists. Reload and try again")
}

/** A purchase can only be made with a vendor that isn't archived. An archived vendor keeps its history on the purchases it already has. */
async function assertVendorUsable(tx: DbOrTx, vendorId: string) {
	const vendor = await tx.orm.public.ShopVendor.whereUnique({ id: vendorId }).select("id", "name", "archivedAt").first()
	if (!vendor) throw new HttpError("NOT_FOUND", "Vendor not found")
	if (isVendorArchived(vendor.archivedAt))
		throw new HttpError("VALIDATION_FAILED", `${vendor.name} is archived. Restore it before buying from it`)
}

interface StageChange {
	after: string
	before: string
	orderId: string
}

/**
 * Move the orders a purchase covers along with its status, forward only. Runs in the caller's transaction, so the purchase and its orders' stages change together. Each move is returned for the audit log, which is written after the transaction commits.
 */
async function advanceOrdersForPurchase(
	tx: DbOrTx,
	status: string,
	shopOrderIds: readonly string[],
	actorId: string | null,
): Promise<StageChange[]> {
	const target = stageForPurchaseStatus(status)
	const ids = [...new Set(shopOrderIds)]
	if (target === null || ids.length === 0) return []
	const orders = await tx.orm.public.ShopOrder.where(order => order.id.in(ids))
		.select("id", "fulfillmentStage", "status")
		.all()
	const changes: StageChange[] = []
	for (const order of orders) {
		if (!orderCanAdvance(order.status)) continue
		const next = advancedStage(order.fulfillmentStage, target)
		if (next === null) continue
		// Conditional on the status and stage just read: an order decided (rejected, cancelled) since this read
		// must not have its stage advanced underneath the decision – that is how a refunded order ends up marked
		// as sent. A lost race advances nothing and records no change.
		const moved = await tx.orm.public.ShopOrder.where({ id: order.id, status: order.status })
			.where(row => row.fulfillmentStage.eq(order.fulfillmentStage))
			.updateAndCount({
				fulfillmentStage: next,
				fulfillmentUpdatedAt: formatDbTimestamp(new Date()),
				lastActorId: actorId,
			})
		if (moved !== 1) continue
		changes.push({ after: next, before: order.fulfillmentStage, orderId: order.id })
	}
	return changes
}

/** One audit row per order whose stage the purchase moved, so the sheet's history shows why it changed. */
async function auditStageChanges(changes: readonly StageChange[], actor: Actor, purchaseId: string) {
	for (const change of changes)
		await logAudit({
			action: AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT,
			actorEmail: actor.email,
			actorId: actor.id,
			metadata: {
				after: { stage: change.after },
				before: { stage: change.before },
				purchaseId,
				reason: "Vendor purchase status",
			},
			targetId: change.orderId,
			targetType: "ShopOrder",
		})
}

/** The purchase and its lines, read back together, as the admin panel shows them. */
export async function getShopPurchase(id: string) {
	const purchase = await db.orm.public.ShopOrderPurchase.whereUnique({ id }).first()
	if (!purchase) return null
	const lines = await db.orm.public.ShopOrderPurchaseLine.where({ purchaseId: id })
		.select("quantity", "shopOrderId")
		.all()
	return { ...purchase, lines }
}

/** Every purchase that covers one shop order, newest first, with its vendor's name. */
export async function listPurchasesForOrder(shopOrderId: string) {
	const links = await db.orm.public.ShopOrderPurchaseLine.where({ shopOrderId }).select("purchaseId", "quantity").all()
	if (links.length === 0) return []
	const purchases = await db.orm.public.ShopOrderPurchase.where(purchase =>
		purchase.id.in(links.map(link => link.purchaseId)),
	)
		.orderBy(purchase => purchase.createdAt.desc())
		.all()
	const vendors = await db.orm.public.ShopVendor.where(vendor =>
		vendor.id.in(purchases.map(purchase => purchase.vendorId)),
	)
		.select("id", "name")
		.all()
	const names = new Map(vendors.map(vendor => [vendor.id, vendor.name]))
	const quantities = new Map(links.map(link => [link.purchaseId, link.quantity]))
	return purchases.map(purchase => ({
		...purchase,
		quantity: quantities.get(purchase.id) ?? 1,
		vendorName: names.get(purchase.vendorId) ?? "",
	}))
}

/** Record a purchase from a vendor and the orders it covers. */
export async function createShopPurchase(input: ShopPurchaseInput, actor: Actor) {
	if (!costPairIsValid(input.costCents, input.currency))
		throw new HttpError("VALIDATION_FAILED", "A cost needs a currency, and a currency needs a cost")
	const orderedAt = dayOrThrow(input.orderedAt)
	const deliveredAt = dayOrThrow(input.deliveredAt)
	const vendorUrl = linkOrNull(input.vendorUrl) ?? null

	const { purchase, changes } = await db.transaction(async tx => {
		await assertVendorUsable(tx, input.vendorId)
		await assertOrdersExist(tx, input.lines)
		const created = await tx.orm.public.ShopOrderPurchase.create({
			costCents: input.costCents,
			currency: input.currency,
			deliveredAt,
			note: input.note,
			orderedAt,
			status: input.status,
			trackingCarrier: input.trackingCarrier,
			trackingNumber: input.trackingNumber,
			vendorId: input.vendorId,
			vendorOrderRef: input.vendorOrderRef,
			vendorUrl,
		})
		for (const line of input.lines)
			await tx.orm.public.ShopOrderPurchaseLine.create({
				purchaseId: created.id,
				quantity: line.quantity,
				shopOrderId: line.shopOrderId,
			})
		const moved = await advanceOrdersForPurchase(
			tx,
			input.status,
			input.lines.map(line => line.shopOrderId),
			actor.id,
		)
		return { changes: moved, purchase: created }
	})
	await auditStageChanges(changes, actor, purchase.id)

	await logAudit({
		action: AuditAction.ADMIN_CREATE_SHOP_PURCHASE,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: {
				costCents: input.costCents,
				currency: input.currency,
				lines: input.lines,
				status: input.status,
				vendorId: input.vendorId,
			},
			reason: "Vendor purchase recorded",
		},
		targetId: purchase.id,
		targetType: "ShopOrderPurchase",
	})
	return getShopPurchase(purchase.id)
}

/**
 * Edit a purchase. Only the fields sent change. A `lines` list replaces the whole set of orders the purchase covers, so the orders it names are checked again.
 */
export async function updateShopPurchase(id: string, input: ShopPurchaseUpdate, actor: Actor) {
	const before = await getShopPurchase(id)
	if (!before) throw new HttpError("NOT_FOUND", "Purchase not found")

	const costCents = input.costCents === undefined ? before.costCents : input.costCents
	const currency = input.currency === undefined ? before.currency : input.currency
	if (!costPairIsValid(costCents, currency))
		throw new HttpError("VALIDATION_FAILED", "A cost needs a currency, and a currency needs a cost")

	const update = {
		...(input.costCents === undefined ? {} : { costCents: input.costCents }),
		...(input.currency === undefined ? {} : { currency: input.currency }),
		...(input.deliveredAt === undefined ? {} : { deliveredAt: dayOrThrow(input.deliveredAt) }),
		...(input.note === undefined ? {} : { note: input.note }),
		...(input.orderedAt === undefined ? {} : { orderedAt: dayOrThrow(input.orderedAt) }),
		...(input.status === undefined ? {} : { status: input.status }),
		...(input.trackingCarrier === undefined ? {} : { trackingCarrier: input.trackingCarrier }),
		...(input.trackingNumber === undefined ? {} : { trackingNumber: input.trackingNumber }),
		...(input.vendorId === undefined ? {} : { vendorId: input.vendorId }),
		...(input.vendorOrderRef === undefined ? {} : { vendorOrderRef: input.vendorOrderRef }),
		...(input.vendorUrl === undefined ? {} : { vendorUrl: linkOrNull(input.vendorUrl) ?? null }),
	}

	const changes = await db.transaction(async tx => {
		if (input.vendorId !== undefined && input.vendorId !== before.vendorId) await assertVendorUsable(tx, input.vendorId)
		if (input.lines !== undefined) {
			await assertOrdersExist(tx, input.lines)
			await tx.orm.public.ShopOrderPurchaseLine.where({ purchaseId: id }).deleteAndCount()
			for (const line of input.lines)
				await tx.orm.public.ShopOrderPurchaseLine.create({
					purchaseId: id,
					quantity: line.quantity,
					shopOrderId: line.shopOrderId,
				})
		}
		if (Object.keys(update).length > 0) await tx.orm.public.ShopOrderPurchase.where({ id }).updateFirst(update)
		// The form sends the status on every save, so an unchanged one moves only the orders just added. Moving the rest again would undo a stage staff have since corrected.
		const status = input.status ?? before.status
		const covered = new Set(before.lines.map(line => line.shopOrderId))
		const orderIds = (input.lines ?? before.lines).map(line => line.shopOrderId)
		return advanceOrdersForPurchase(
			tx,
			status,
			status === before.status ? orderIds.filter(orderId => !covered.has(orderId)) : orderIds,
			actor.id,
		)
	})
	await auditStageChanges(changes, actor, id)

	const after = await getShopPurchase(id)
	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_PURCHASE,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: after && {
				costCents: after.costCents,
				currency: after.currency,
				lines: after.lines,
				status: after.status,
				vendorId: after.vendorId,
			},
			before: {
				costCents: before.costCents,
				currency: before.currency,
				lines: before.lines,
				status: before.status,
				vendorId: before.vendorId,
			},
		},
		targetId: id,
		targetType: "ShopOrderPurchase",
	})
	return after
}

/** A purchase is still open while its goods are on the way or not yet placed. */
const OPEN_PURCHASE_STATUSES = new Set<string>(["PLACED", "SHIPPED", "BACKORDERED"])

export type PurchaseState = "all" | "open" | "delivered"

/**
 * Every purchase for the Purchases tab, newest first, with its vendor's name and the orders it covers by number and item. Participants' names and addresses aren't read here: the tab links to the order instead.
 */
export async function listShopPurchases(filters: { vendorId?: string; state: PurchaseState }) {
	const purchases = await db.orm.public.ShopOrderPurchase.orderBy(purchase => purchase.createdAt.desc()).all()
	const kept = purchases.filter(purchase => {
		if (filters.vendorId && purchase.vendorId !== filters.vendorId) return false
		if (filters.state === "open") return OPEN_PURCHASE_STATUSES.has(purchase.status)
		if (filters.state === "delivered") return purchase.status === "DELIVERED"
		return true
	})
	if (kept.length === 0) return []

	const ids = kept.map(purchase => purchase.id)
	const [vendors, lines] = await Promise.all([
		db.orm.public.ShopVendor.select("id", "name").all(),
		db.orm.public.ShopOrderPurchaseLine.where(line => line.purchaseId.in(ids))
			.select("purchaseId", "quantity", "shopOrderId")
			.all(),
	])
	const orderIds = [...new Set(lines.map(line => line.shopOrderId))]
	const orders =
		orderIds.length > 0
			? await db.orm.public.ShopOrder.where(order => order.id.in(orderIds))
					.select("id", "itemNameSnapshot", "orderNumber")
					.all()
			: []
	const vendorNames = new Map(vendors.map(vendor => [vendor.id, vendor.name]))
	const orderById = new Map(orders.map(order => [order.id, order]))

	return kept.map(purchase => ({
		costCents: purchase.costCents,
		covers: lines
			.filter(line => line.purchaseId === purchase.id)
			.map(line => {
				const order = orderById.get(line.shopOrderId)
				return {
					item: order?.itemNameSnapshot ?? "",
					orderId: line.shopOrderId,
					orderNumber: order?.orderNumber ?? 0,
					quantity: line.quantity,
				}
			}),
		currency: purchase.currency,
		deliveredAt: purchase.deliveredAt,
		id: purchase.id,
		orderedAt: purchase.orderedAt,
		status: purchase.status,
		trackingCarrier: purchase.trackingCarrier,
		trackingNumber: purchase.trackingNumber,
		vendorId: purchase.vendorId,
		vendorName: vendorNames.get(purchase.vendorId) ?? "",
		vendorOrderRef: purchase.vendorOrderRef,
		vendorUrl: purchase.vendorUrl,
	}))
}
