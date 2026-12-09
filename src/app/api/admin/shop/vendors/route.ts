import { ok } from "@/lib/api"
import { withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { listShopVendors } from "@/lib/shop-vendor-admin"

export const dynamic = "force-dynamic"

/**
 * The vendors read stays REST (the admin page reads the same rows server-side); creating and editing vendors are RPC procedures in `lib/rpc/routers/admin-shop`.
 */

/** Every shop vendor, archived ones included. */
export const GET = withPermission(Permission.MANAGE_SHOP, async () => ok({ vendors: await listShopVendors() }))
