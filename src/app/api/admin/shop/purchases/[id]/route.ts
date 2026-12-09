import { ok } from "@/lib/api"
import { HttpError } from "@/lib/errors"
import { type AuthedContext, withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { getShopPurchase } from "@/lib/shop-purchase-admin"

interface Params {
	params: Promise<{ id: string }>
}

/**
 * One purchase read stays REST (no browser caller fetches it); editing is the `admin.shop.updatePurchase` RPC procedure.
 */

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
