import { fail, ok, parseBody } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { ShopOrderStatus } from "@/lib/enums"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { sanitize } from "@/lib/sanitize"
import { orderDecisionSchema } from "@/lib/schemas/admin"
import { fulfillOrder, getStaffOrder, rejectOrder } from "@/lib/shop"
import { formatDbTimestamp } from "@/lib/time"

interface Params {
	params: Promise<{ id: string }>
}

export const POST = withWritePermission(
	Permission.FULFILL_ORDERS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params

		const parsed = await parseBody(req, orderDecisionSchema)
		if (parsed.error) return parsed.error
		const body = parsed.data

		const before = await db.orm.public.ShopOrder.whereUnique({ id }).select("holdReason", "status").first()
		if (!before) return fail("NOT_FOUND", "Order not found")

		if (body.action === "FULFILL") {
			const order = await fulfillOrder(id, gate.user.id, {
				carrier: body.trackingCarrier ? sanitize(body.trackingCarrier) : null,
				number: body.trackingNumber ? sanitize(body.trackingNumber) : null,
			})
			await logAudit({
				action: AuditAction.ADMIN_FULFILL_ORDER,
				actorEmail: gate.user.email,
				actorId: gate.user.id,
				metadata: { after: { status: order.status }, before: { status: before.status } },
				targetId: id,
				targetType: "ShopOrder",
			})
			return ok({ order: await getStaffOrder(id) })
		}

		if (body.action === "REJECT") {
			// The refund is a new positive ledger row, never an edit to the debit.
			const order = await rejectOrder(id, gate.user.id, sanitize(body.reason))
			await logAudit({
				action: AuditAction.ADMIN_REJECT_ORDER,
				actorEmail: gate.user.email,
				actorId: gate.user.id,
				metadata: {
					after: { status: order.status },
					before: { status: before.status },
					reason: body.reason,
					refunded: order.totalCredits,
				},
				targetId: id,
				targetType: "ShopOrder",
			})
			return ok({ order: await getStaffOrder(id) })
		}

		if (body.action === "UPDATE_HOLD") {
			if (before.status !== ShopOrderStatus.ON_HOLD)
				return fail("CONFLICT", "Only an order on hold has a hold reason to change")
			// Conditional on the status just read, so an order released or decided meanwhile is not written to.
			const reason = sanitize(body.reason)
			const updated = await db.orm.public.ShopOrder.where({ id, status: ShopOrderStatus.ON_HOLD }).updateAndCount({
				holdReason: reason,
				lastActorId: gate.user.id,
			})
			if (updated !== 1) return fail("CONFLICT", "This order was decided by someone else")
			await logAudit({
				action: AuditAction.ADMIN_UPDATE_ORDER_FULFILLMENT,
				actorEmail: gate.user.email,
				actorId: gate.user.id,
				metadata: {
					after: { holdReason: reason },
					before: { holdReason: before.holdReason },
					reason: "Hold reason changed",
				},
				targetId: id,
				targetType: "ShopOrder",
			})
			return ok({ order: await getStaffOrder(id) })
		}

		if (before.status !== ShopOrderStatus.PENDING) return fail("CONFLICT", "Only a pending order can be put on hold")
		// Conditional on the status just read: a concurrent fulfil or reject landing between the read and the write must not be overwritten back to ON_HOLD.
		const held = await db.orm.public.ShopOrder.where({ id, status: ShopOrderStatus.PENDING }).updateAndCount({
			heldAt: formatDbTimestamp(new Date()),
			holdReason: sanitize(body.reason),
			lastActorId: gate.user.id,
			status: ShopOrderStatus.ON_HOLD,
		})
		if (held !== 1) return fail("CONFLICT", "This order was decided by someone else")
		return ok({ order: await getStaffOrder(id) })
	},
)
