import { ok } from "@/lib/api"
import { type AuthedContext, withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { listPurchasesForOrder } from "@/lib/shop-purchase-admin"

interface Params {
	params: Promise<{ id: string }>
}

/** Every vendor purchase that covers one shop order. */
export const GET = withPermission(
	Permission.FULFILL_ORDERS,
	async (_req: Request, { params }: Params & AuthedContext) => {
		const { id } = await params
		return ok({ purchases: await listPurchasesForOrder(id) })
	},
)
