import { ok, parseBody } from "@/lib/api"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { shopVendorUpdateSchema } from "@/lib/schemas/admin"
import { setShopVendorArchived, updateShopVendor } from "@/lib/shop-vendor-admin"

interface Params {
	params: Promise<{ id: string }>
}

/** Edit a vendor, or archive and restore it with `archived`. */
export const PATCH = withWritePermission(
	Permission.MANAGE_SHOP,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params
		const parsed = await parseBody(req, shopVendorUpdateSchema)
		if (parsed.error) return parsed.error
		const { archived, ...fields } = parsed.data
		if (archived !== undefined) await setShopVendorArchived(id, archived, gate.user)
		if (Object.keys(fields).length > 0) await updateShopVendor(id, fields, gate.user)
		return ok({ archived: archived ?? null })
	},
)
