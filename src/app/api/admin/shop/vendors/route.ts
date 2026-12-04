import { ok, parseBody } from "@/lib/api"
import { withPermission, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { shopVendorSchema } from "@/lib/schemas/admin"
import { createShopVendor, listShopVendors } from "@/lib/shop-vendor-admin"

export const dynamic = "force-dynamic"

/** Every shop vendor, archived ones included. */
export const GET = withPermission(Permission.MANAGE_SHOP, async () => ok({ vendors: await listShopVendors() }))

export const POST = withWritePermission(Permission.MANAGE_SHOP, async (req: Request, { gate }) => {
	const parsed = await parseBody(req, shopVendorSchema)
	if (parsed.error) return parsed.error
	const vendor = await createShopVendor(parsed.data, gate.user)
	return ok({ vendor }, { status: 201 })
})
