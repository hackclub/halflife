import type { Models } from "@/app/generated/prisma8/contract.d"
import { HcbGrantCardStatus } from "@/lib/enums"
import { hcbGrantUrl } from "@/lib/hcb-grant-url"
import { parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * The buyer's own view of an order, shared by the purchase response and the order list so the two cannot drift. `unitCostUsd` (what Hack Club pays), the encrypted address/phone and `lastActorId` are staff-side and never selected. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns.
 */
export interface ShopOrderPublic {
	cancellationReason: string | null
	cancelledAt: Date | null
	deliveryPreference: Models.public_ShopOrder["deliveryPreference"]
	fulfilledAt: Date | null
	fulfillmentMethod: Models.public_ShopOrder["fulfillmentMethod"]
	fulfillmentStage: Models.public_ShopOrder["fulfillmentStage"]
	fulfillmentUpdatedAt: Date | null
	/** When this order's grant card was issued, when it was paid for that way. Null until then. */
	grantCardIssuedAt: Date | null
	/** The grant card's own status alongside its issue date, so a maker can tell issued from still-preparing. Null with no card. */
	grantCardStatus: Models.public_HcbShopGrantCard["status"] | null
	/** The public HCB page for this order's grant card while the card stands. Null before it is issued, and once it is cancelled or returned. */
	grantCardUrl: string | null
	heldAt: Date | null
	holdReason: string | null
	id: string
	itemNameSnapshot: string
	orderNumber: number
	placedAt: Date
	quantity: number
	rejectedAt: Date | null
	rejectionReason: string | null
	shopItemId: string
	status: Models.public_ShopOrder["status"]
	totalCredits: number
	trackingCarrier: string | null
	trackingNumber: string | null
	unitCredits: number
}

/** The fields of the buyer's view, for selects. */
export const shopOrderPublicFields = [
	"cancellationReason",
	"cancelledAt",
	"deliveryPreference",
	"fulfilledAt",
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
	"unitCredits",
] as const

/**
 * What a FULFILL_ORDERS surface may see. `unitCostUsd` (what Hack Club pays) is needed to price a shipment, but the encrypted address/phone and `lastActorId` are not, and a route that returns a whole row ships them by accident.
 *
 * What the buyer wrote about the order. Staff are the ones who fulfil it, so it is theirs to read; the buyer's own view above leaves it out, because it is a note to staff rather than part of the order's state.
 */
export const shopOrderStaffFields = [...shopOrderPublicFields, "grantCardMerchantIds", "unitCostUsd", "userId"] as const

/** One staff-view row as Prisma 8 reads it: timestamps stay text until each reader parses them. */
export type ShopOrderStaffRow = Pick<Models.public_ShopOrder, (typeof shopOrderStaffFields)[number]> & {
	notes: { authorId: string; body: string; createdAt: string }[]
}

export interface ShopOrderStaffView
	extends Omit<
		ShopOrderStaffRow,
		"cancelledAt" | "fulfilledAt" | "fulfillmentUpdatedAt" | "heldAt" | "placedAt" | "rejectedAt" | "notes"
	> {
	cancelledAt: Date | null
	fulfilledAt: Date | null
	fulfillmentUpdatedAt: Date | null
	heldAt: Date | null
	notes: { authorId: string; body: string; createdAt: Date }[]
	placedAt: Date
	rejectedAt: Date | null
}

export function toShopOrderStaffView(row: ShopOrderStaffRow): ShopOrderStaffView {
	return {
		...row,
		cancelledAt: parseNullableTimestamp(row.cancelledAt),
		fulfilledAt: parseNullableTimestamp(row.fulfilledAt),
		fulfillmentUpdatedAt: parseNullableTimestamp(row.fulfillmentUpdatedAt),
		heldAt: parseNullableTimestamp(row.heldAt),
		notes: row.notes.map(note => ({ ...note, createdAt: parseDbTimestamp(note.createdAt) })),
		placedAt: parseDbTimestamp(row.placedAt),
		rejectedAt: parseNullableTimestamp(row.rejectedAt),
	}
}

/** Parse a public-view order row's timestamps. Prisma 8 reads them as PostgreSQL text. */
type ShopOrderPublicRow = Pick<Models.public_ShopOrder, (typeof shopOrderPublicFields)[number]>

export function toShopOrderPublic(
	row: ShopOrderPublicRow,
	grantCard?: {
		hcbCardGrantId: string | null
		issuedAt: string | null
		status: Models.public_HcbShopGrantCard["status"]
	} | null,
): ShopOrderPublic {
	return {
		...row,
		cancelledAt: parseNullableTimestamp(row.cancelledAt),
		fulfilledAt: parseNullableTimestamp(row.fulfilledAt),
		fulfillmentUpdatedAt: parseNullableTimestamp(row.fulfillmentUpdatedAt),
		grantCardIssuedAt: grantCard ? parseNullableTimestamp(grantCard.issuedAt) : null,
		grantCardStatus: grantCard?.status ?? null,
		grantCardUrl:
			grantCard?.hcbCardGrantId && grantCard.status === HcbGrantCardStatus.ISSUED
				? hcbGrantUrl(grantCard.hcbCardGrantId)
				: null,
		heldAt: parseNullableTimestamp(row.heldAt),
		placedAt: parseDbTimestamp(row.placedAt),
		rejectedAt: parseNullableTimestamp(row.rejectedAt),
	}
}
