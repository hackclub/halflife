import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import { isVendorArchived, vendorSlug } from "@/lib/shop-vendors"
import { formatDbTimestamp } from "@/lib/time"

interface Actor {
	email: string | null
	id: string | null
}

export interface ShopVendorInput {
	name?: string
	sourceNote?: string
}

/** Add a vendor. The slug is fixed from the name now, and a name already in use is a conflict rather than a second vendor. */
export async function createShopVendor(input: { name: string; sourceNote: string }, actor: Actor) {
	const slug = vendorSlug(input.name)
	const existing = await db.orm.public.ShopVendor.whereUnique({ slug }).select("id").first()
	if (existing) throw new HttpError("CONFLICT", `A vendor called "${input.name}" already exists`)

	const vendor = await db.orm.public.ShopVendor.create({
		name: input.name,
		slug,
		sourceNote: input.sourceNote,
	})
	await logAudit({
		action: AuditAction.ADMIN_CREATE_SHOP_VENDOR,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: { after: { name: vendor.name, sourceNote: vendor.sourceNote }, reason: "Shop vendor created" },
		targetId: vendor.id,
		targetType: "ShopVendor",
	})
	return vendor
}

/** Edit a vendor's name or note. The slug stays put: it is how the vendor is found, whatever it is called. */
export async function updateShopVendor(id: string, input: ShopVendorInput, actor: Actor) {
	const before = await db.orm.public.ShopVendor.whereUnique({ id }).first()
	if (!before) throw new HttpError("NOT_FOUND", "Vendor not found")

	const vendor = await db.orm.public.ShopVendor.where({ id }).updateFirst({
		...(input.name === undefined ? {} : { name: input.name }),
		...(input.sourceNote === undefined ? {} : { sourceNote: input.sourceNote }),
	})
	if (!vendor) throw new HttpError("NOT_FOUND", "Vendor not found")

	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_VENDOR,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: { name: vendor.name, sourceNote: vendor.sourceNote },
			before: { name: before.name, sourceNote: before.sourceNote },
		},
		targetId: id,
		targetType: "ShopVendor",
	})
	return vendor
}

/** Archive a vendor, or restore it. An archived vendor keeps its name and history, and can't be picked for a new purchase. */
export async function setShopVendorArchived(id: string, archived: boolean, actor: Actor) {
	const before = await db.orm.public.ShopVendor.whereUnique({ id }).first()
	if (!before) throw new HttpError("NOT_FOUND", "Vendor not found")
	if (isVendorArchived(before.archivedAt) === archived)
		throw new HttpError("CONFLICT", archived ? `${before.name} is already archived` : `${before.name} is not archived`)

	await db.orm.public.ShopVendor.where({ id }).updateFirst({
		archivedAt: archived ? formatDbTimestamp(new Date()) : null,
	})
	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_VENDOR,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: { archived, name: before.name },
			before: { archived: isVendorArchived(before.archivedAt), name: before.name },
			reason: archived ? "Shop vendor archived" : "Shop vendor restored",
		},
		targetId: id,
		targetType: "ShopVendor",
	})
}

/** Every vendor, by name. Archived ones are included so the list shows the whole history. */
export function listShopVendors() {
	return db.orm.public.ShopVendor.orderBy(vendor => vendor.name.asc()).all()
}
