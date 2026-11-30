import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import type { ShopOrderStatus } from "@/lib/enums"
import { decodeCursor, encodeCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** One row of the admin order directory: the staff-safe columns plus buyer and item names. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns, so the API's JSON keeps its ISO shapes. */
export interface OrderDirectoryRow {
	deliveryPreference: Models.public_ShopOrder["deliveryPreference"]
	fulfilledAt: Date | null
	fulfillmentMethod: Models.public_ShopOrder["fulfillmentMethod"]
	fulfillmentStage: Models.public_ShopOrder["fulfillmentStage"]
	fulfillmentUpdatedAt: Date | null
	heldAt: Date | null
	holdReason: string | null
	id: string
	itemNameSnapshot: string
	notes: { authorId: string; body: string; createdAt: Date }[]
	orderNumber: number
	placedAt: Date
	quantity: number
	rejectedAt: Date | null
	rejectionReason: string | null
	shopItem: { id: string; name: string }
	shopItemId: string
	status: Models.public_ShopOrder["status"]
	totalCredits: number
	trackingCarrier: string | null
	trackingNumber: string | null
	unitCostUsd: number | null
	unitCredits: number
	user: { displayName: string | null; id: string; name: string | null }
	userId: string
}

export async function listOrders(opts: {
	status?: ShopOrderStatus
	cursor?: string
	limit: number
}): Promise<{ items: OrderDirectoryRow[]; nextCursor: string | null }> {
	const filtered = db.orm.public.ShopOrder.where(opts.status ? { status: opts.status } : {}).orderBy([
		order => order.placedAt.desc(),
		order => order.id.desc(),
	])
	// Only the API reads this list, so a cursor that is not one of ours is a bad request rather than a page to fall back to.
	const position = opts.cursor === undefined ? null : decodeCursor(opts.cursor)
	// Explicit select, not a whole row: a whole-row response would carry the encrypted address/phone and `lastActorId` this API has no use for.
	const paged = position?.at ? filtered.cursor({ id: position.id, placedAt: formatDbTimestamp(position.at) }) : filtered
	const rows = await paged
		.limit(opts.limit + 1)
		.select(
			"fulfilledAt",
			"deliveryPreference",
			"fulfillmentMethod",
			"fulfillmentStage",
			"fulfillmentUpdatedAt",
			"heldAt",
			"holdReason",
			"id",
			"itemNameSnapshot",
			"orderNumber",
			"placedAt",
			"quantity",
			"rejectedAt",
			"rejectionReason",
			"shopItemId",
			"status",
			"totalCredits",
			"trackingCarrier",
			"trackingNumber",
			"unitCostUsd",
			"unitCredits",
			"userId",
		)
		.include("notes", notes => notes.select("authorId", "body", "createdAt"))
		.include("shopItem", item => item.select("id", "name"))
		.include("user", user => user.select("displayName", "id", "name"))
		.all()
	const items = rows.slice(0, opts.limit).map(row => {
		if (!row.shopItem) throw new Error(`order ${row.id} has no item`)
		if (!row.user) throw new Error(`order ${row.id} has no buyer`)
		return {
			deliveryPreference: row.deliveryPreference,
			fulfilledAt: parseNullableTimestamp(row.fulfilledAt),
			fulfillmentMethod: row.fulfillmentMethod,
			fulfillmentStage: row.fulfillmentStage,
			fulfillmentUpdatedAt: parseNullableTimestamp(row.fulfillmentUpdatedAt),
			heldAt: parseNullableTimestamp(row.heldAt),
			holdReason: row.holdReason,
			id: row.id,
			itemNameSnapshot: row.itemNameSnapshot,
			notes: row.notes.map(note => ({
				authorId: note.authorId,
				body: note.body,
				createdAt: parseDbTimestamp(note.createdAt),
			})),
			orderNumber: row.orderNumber,
			placedAt: parseDbTimestamp(row.placedAt),
			quantity: row.quantity,
			rejectedAt: parseNullableTimestamp(row.rejectedAt),
			rejectionReason: row.rejectionReason,
			shopItem: row.shopItem,
			shopItemId: row.shopItemId,
			status: row.status,
			totalCredits: row.totalCredits,
			trackingCarrier: row.trackingCarrier,
			trackingNumber: row.trackingNumber,
			unitCostUsd: row.unitCostUsd,
			unitCredits: row.unitCredits,
			user: row.user,
			userId: row.userId,
		}
	})
	const last = items.at(-1)
	return {
		items,
		nextCursor: rows.length > opts.limit && last ? encodeCursor({ at: last.placedAt, id: last.id }) : null,
	}
}

/**
 * Awards to ship, newest qualification first. `encryptedAddress` is read only to answer "is an address locked on file"; the ciphertext never leaves the server.
 */
/** Printer awards with the ciphertext folded into an on-file flag. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns. */
export interface PrinterAwardRow {
	addressLockedAt: Date | null
	addressOnFile: boolean
	deliveredAt: Date | null
	id: string
	qualifiedAt: Date
	revokedAt: Date | null
	revokedReason: string | null
	shippedAt: Date | null
	status: Models.public_PrinterAward["status"]
	trackingCarrier: string | null
	trackingNumber: string | null
	user: { displayName: string | null; id: string; name: string | null }
}

export async function listPrinterAwards(limit = 100): Promise<PrinterAwardRow[]> {
	const rows = await db.orm.public.PrinterAward.orderBy(award => award.qualifiedAt.desc())
		.limit(limit)
		.select(
			"addressLockedAt",
			"deliveredAt",
			"encryptedAddress",
			"id",
			"qualifiedAt",
			"revokedAt",
			"revokedReason",
			"shippedAt",
			"status",
			"trackingCarrier",
			"trackingNumber",
		)
		.include("user", user => user.select("displayName", "id", "name"))
		.all()
	return rows.map(({ encryptedAddress, user, ...award }) => {
		if (!user) throw new Error(`printer award ${award.id} has no user`)
		return Object.assign(award, {
			addressLockedAt: parseNullableTimestamp(award.addressLockedAt),
			addressOnFile: encryptedAddress !== "",
			deliveredAt: parseNullableTimestamp(award.deliveredAt),
			qualifiedAt: parseDbTimestamp(award.qualifiedAt),
			revokedAt: parseNullableTimestamp(award.revokedAt),
			shippedAt: parseNullableTimestamp(award.shippedAt),
			user,
		})
	})
}
