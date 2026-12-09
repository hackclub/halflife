import { ok } from "@/lib/api"
import { withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"

export const dynamic = "force-dynamic"

/**
 * The catalogue read stays REST (the admin page reads the same rows server-side); creating and editing items are RPC procedures in `lib/rpc/routers/admin-shop`.
 */

export const GET = withPermission(Permission.MANAGE_SHOP, async () =>
	ok({
		items: await db.orm.public.ShopItem.orderBy([item => item.sortOrder.asc(), item => item.name.asc()]).all(),
	}),
)
