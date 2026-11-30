import { fail, ok, parseBody } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { ShopFulfillmentStage, ShopOrderStatus } from "@/lib/enums"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { FULFILLMENT_ORDER_STATUSES, fulfillmentStageOf } from "@/lib/queries/fulfillment"
import { orderFulfillmentSchema } from "@/lib/schemas/admin"
import { formatDbTimestamp } from "@/lib/time"

interface Params {
	params: Promise<{ id: string }>
}

/**
 * Mark how an order ships and how far it has got. Bookkeeping only: it moves no coins and does not touch the order's approve/reject status.
 */
export const PATCH = withWritePermission(
	Permission.FULFILL_ORDERS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params

		const parsed = await parseBody(req, orderFulfillmentSchema)
		if (parsed.error) return parsed.error
		const body = parsed.data

		const before = await db.orm.public.ShopOrder.whereUnique({ id })
			.select("fulfillmentMethod", "fulfillmentStage", "status")
			.first()
		if (!before) return fail("NOT_FOUND", "Order not found")
		if (!FULFILLMENT_ORDER_STATUSES.includes(before.status)) return fail("CONFLICT", "This order was rejected")
		// The method can still be recorded – it may have gone out before the cancellation – but the stage cannot pretend it is still shipping.
		if (
			before.status === ShopOrderStatus.CANCELLED
			&& body.stage !== undefined
			&& body.stage !== ShopFulfillmentStage.CANCELLED
		)
			return fail("CONFLICT", "The participant cancelled this order")
		// Cancelled is a participant decision with a refund attached. Letting staff set the stage here would mark an order cancelled without returning its coins.
		if (before.status !== ShopOrderStatus.CANCELLED && body.stage === ShopFulfillmentStage.CANCELLED)
			return fail("VALIDATION_FAILED", "Use Reject and refund to cancel an order")

		// Conditional on the status that was just read: an order rejected between that read and this write must not be marked as on its way out.
		const updated = await db.orm.public.ShopOrder.where({ id, status: before.status }).updateAndCount({
			...(body.method === undefined ? {} : { fulfillmentMethod: body.method }),
			...(body.stage === undefined ? {} : { fulfillmentStage: body.stage }),
			fulfillmentUpdatedAt: formatDbTimestamp(new Date()),
			lastActorId: gate.user.id,
		})
		if (updated !== 1) return fail("CONFLICT", "This order was decided by someone else")

		const order = await db.orm.public.ShopOrder.whereUnique({ id })
			.select("fulfillmentMethod", "fulfillmentStage", "id", "status")
			.firstOrThrow()

		await logAudit({
			action: AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT,
			actorEmail: gate.user.email,
			actorId: gate.user.id,
			metadata: {
				after: { method: order.fulfillmentMethod, stage: fulfillmentStageOf(order) },
				before: { method: before.fulfillmentMethod, stage: fulfillmentStageOf(before) },
			},
			targetId: id,
			targetType: "ShopOrder",
		})

		return ok({ order })
	},
)
