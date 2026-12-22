import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { syncItemMerchantIds } from "@/lib/grant-card-merchant-links"
import { diffMerchantLinks, isArchived, merchantSlug } from "@/lib/grant-card-merchants"
import db, { type DbOrTx } from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

interface Actor {
	email: string | null
	id: string | null
}

/**
 * Replace an item's merchant links with exactly `merchantIds`, then recompute its flat list. Runs inside the caller's transaction so the links and the list never disagree.
 */
export async function setItemMerchants(
	tx: DbOrTx,
	shopItemId: string,
	merchantIds: readonly string[],
): Promise<string[]> {
	const wanted = [...new Set(merchantIds)]
	if (wanted.length > 0) {
		const found = await tx.orm.public.GrantCardMerchant.where(merchant => merchant.id.in(wanted))
			.select("id", "archivedAt")
			.all()
		if (found.length !== wanted.length)
			throw new HttpError("VALIDATION_FAILED", "One of those merchants no longer exists. Reload and try again")
		if (found.some(merchant => isArchived(merchant.archivedAt)))
			throw new HttpError("VALIDATION_FAILED", "An archived merchant cannot be linked. Restore it first")
	}

	const current = await tx.orm.public.ShopItemGrantCardMerchant.where({ shopItemId }).select("merchantId").all()
	const { add, remove } = diffMerchantLinks(
		current.map(link => link.merchantId),
		wanted,
	)
	for (const merchantId of remove)
		await tx.orm.public.ShopItemGrantCardMerchant.where({ merchantId, shopItemId }).deleteFirst()
	for (const merchantId of add) await tx.orm.public.ShopItemGrantCardMerchant.create({ merchantId, shopItemId })

	return syncItemMerchantIds(tx, shopItemId)
}

export interface MerchantInput {
	merchantIds?: readonly string[]
	name?: string
	sourceNote?: string
}

export async function createGrantCardMerchant(
	input: { merchantIds: readonly string[]; name: string; sourceNote: string },
	actor: Actor,
) {
	const slug = merchantSlug(input.name)
	const existing = await db.orm.public.GrantCardMerchant.whereUnique({ slug }).select("id").first()
	if (existing) throw new HttpError("CONFLICT", `A merchant called "${input.name}" already exists`)

	const merchant = await db.orm.public.GrantCardMerchant.create({
		merchantIds: [...new Set(input.merchantIds)],
		name: input.name,
		slug,
		sourceNote: input.sourceNote,
	})
	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_ITEM,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: { merchantIds: [...merchant.merchantIds], name: merchant.name },
			reason: "Grant card merchant created",
		},
		targetId: merchant.id,
		targetType: "GrantCardMerchant",
	})
	return merchant
}

/**
 * Edit a merchant. Its linked items are recomputed afterwards, so their card lists follow the new IDs at once. The slug stays put: it is how a merchant is found, whatever it is called.
 */
export async function updateGrantCardMerchant(id: string, input: MerchantInput, actor: Actor) {
	const before = await db.orm.public.GrantCardMerchant.whereUnique({ id }).first()
	if (!before) throw new HttpError("NOT_FOUND", "Merchant not found")

	const merchant = await db.transaction(async tx => {
		const updated = await tx.orm.public.GrantCardMerchant.where({ id }).updateFirst({
			...(input.name === undefined ? {} : { name: input.name }),
			...(input.sourceNote === undefined ? {} : { sourceNote: input.sourceNote }),
			...(input.merchantIds === undefined ? {} : { merchantIds: [...new Set(input.merchantIds)] }),
		})
		if (!updated) throw new HttpError("NOT_FOUND", "Merchant not found")
		const linked = await tx.orm.public.ShopItemGrantCardMerchant.where({ merchantId: id }).select("shopItemId").all()
		for (const link of linked) await syncItemMerchantIds(tx, link.shopItemId)
		return updated
	})

	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_ITEM,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: { merchantIds: [...merchant.merchantIds], name: merchant.name, sourceNote: merchant.sourceNote },
			before: { merchantIds: [...before.merchantIds], name: before.name, sourceNote: before.sourceNote },
		},
		targetId: id,
		targetType: "GrantCardMerchant",
	})
	return merchant
}

/**
 * Archive a merchant, or restore it. Only a merchant no item uses can be archived: an archived one keeps its IDs, so it can come back, but no item can be linked to it while it is archived.
 */
export async function setGrantCardMerchantArchived(id: string, archived: boolean, actor: Actor) {
	const before = await db.orm.public.GrantCardMerchant.whereUnique({ id }).first()
	if (!before) throw new HttpError("NOT_FOUND", "Merchant not found")
	if (isArchived(before.archivedAt) === archived)
		throw new HttpError("CONFLICT", archived ? `${before.name} is already archived` : `${before.name} is not archived`)
	if (archived) {
		const linked = await db.orm.public.ShopItemGrantCardMerchant.where({ merchantId: id }).select("shopItemId").all()
		if (linked.length > 0)
			throw new HttpError("CONFLICT", `${before.name} is still linked to ${linked.length} item(s). Unlink it first`)
	}

	await db.orm.public.GrantCardMerchant.where({ id }).updateFirst({
		archivedAt: archived ? formatDbTimestamp(new Date()) : null,
	})
	await logAudit({
		action: AuditAction.ADMIN_UPDATE_SHOP_ITEM,
		actorEmail: actor.email,
		actorId: actor.id,
		metadata: {
			after: { archived, name: before.name },
			before: { archived: isArchived(before.archivedAt), name: before.name },
			reason: archived ? "Grant card merchant archived" : "Grant card merchant restored",
		},
		targetId: id,
		targetType: "GrantCardMerchant",
	})
}

/** Every active merchant, by name, with how many IDs it holds: what the item form needs to offer. */
export async function listGrantCardMerchantOptions(): Promise<{ id: string; idCount: number; name: string }[]> {
	const merchants = await db.orm.public.GrantCardMerchant.where(merchant => merchant.archivedAt.isNull())
		.orderBy(merchant => merchant.name.asc())
		.select("id", "merchantIds", "name")
		.all()
	return merchants.map(merchant => ({ id: merchant.id, idCount: merchant.merchantIds.length, name: merchant.name }))
}

/** The IDs of the merchants an item is linked to. */
export async function linkedGrantCardMerchantIds(shopItemId: string): Promise<string[]> {
	const links = await db.orm.public.ShopItemGrantCardMerchant.where({ shopItemId }).select("merchantId").all()
	return links.map(link => link.merchantId)
}
