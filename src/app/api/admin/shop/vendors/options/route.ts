import { ok } from "@/lib/api"
import { withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"

export const dynamic = "force-dynamic"

/**
 * The vendors a purchase can be made from: the active ones, by name. Read under FULFILL_ORDERS, so staff recording a purchase can pick a vendor without being able to manage the list.
 */
export const GET = withPermission(Permission.FULFILL_ORDERS, async () => {
	const vendors = await db.orm.public.ShopVendor.where(vendor => vendor.archivedAt.isNull())
		.orderBy(vendor => vendor.name.asc())
		.select("id", "name")
		.all()
	return ok({ vendors })
})
