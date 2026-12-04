import { ok, parseBody } from "@/lib/api"
import { HttpError } from "@/lib/errors"
import { type AuthedContext, withPermission, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { shopPurchaseUpdateSchema } from "@/lib/schemas/admin"
import { getShopPurchase, updateShopPurchase } from "@/lib/shop-purchase-admin"

interface Params {
	params: Promise<{ id: string }>
}

/** One purchase, with the orders it covers. */
export const GET = withPermission(
	Permission.FULFILL_ORDERS,
	async (_req: Request, { params }: Params & AuthedContext) => {
		const { id } = await params
		const purchase = await getShopPurchase(id)
		if (!purchase) throw new HttpError("NOT_FOUND", "Purchase not found")
		return ok({ purchase })
	},
)

/** Edit a purchase. Only the fields sent change. */
export const PATCH = withWritePermission(
	Permission.FULFILL_ORDERS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params
		const parsed = await parseBody(req, shopPurchaseUpdateSchema)
		if (parsed.error) return parsed.error
		const purchase = await updateShopPurchase(id, parsed.data, gate.user)
		return ok({ purchase })
	},
)
