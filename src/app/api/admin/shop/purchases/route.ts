import { ok, parseBody } from "@/lib/api"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { shopPurchaseSchema } from "@/lib/schemas/admin"
import { createShopPurchase } from "@/lib/shop-purchase-admin"

export const dynamic = "force-dynamic"

/** Record a purchase from a vendor, and the shop orders it covers. */
export const POST = withWritePermission(Permission.FULFILL_ORDERS, async (req: Request, { gate }: AuthedContext) => {
	const parsed = await parseBody(req, shopPurchaseSchema)
	if (parsed.error) return parsed.error
	const purchase = await createShopPurchase(parsed.data, gate.user)
	return ok({ purchase }, { status: 201 })
})
