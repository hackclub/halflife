import { ok } from "@/lib/api"
import { withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"

export const dynamic = "force-dynamic"

/**
 * The merchants read stays REST (the admin page reads the same rows server-side); creating and editing merchants are RPC procedures in `lib/rpc/routers/admin-shop`.
 */

/** Every grant card merchant, with how many shop items link to it. */
export const GET = withPermission(Permission.MANAGE_SHOP, async () => {
	const [merchants, links] = await Promise.all([
		db.orm.public.GrantCardMerchant.orderBy(merchant => merchant.name.asc()).all(),
		db.orm.public.ShopItemGrantCardMerchant.select("merchantId").all(),
	])
	const counts = new Map<string, number>()
	for (const link of links) counts.set(link.merchantId, (counts.get(link.merchantId) ?? 0) + 1)
	return ok({
		merchants: merchants.map(merchant => ({ ...merchant, itemCount: counts.get(merchant.id) ?? 0 })),
	})
})
