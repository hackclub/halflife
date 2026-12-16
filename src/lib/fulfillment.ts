import type { ShopDeliveryPreference, ShopFulfillmentMethod, ShopFulfillmentStage } from "@/lib/enums"

/** The buyer's choice, in the words staff act on. */
export const DELIVERY_LABELS: { [_ in ShopDeliveryPreference]: string } = {
	GRANT_CARD: "Grant card requested",
	SHIP: "Ship to address",
}

export const METHOD_LABELS: { [_ in ShopFulfillmentMethod]: string } = {
	BULK_TO_HQ: "Bulk ordering to HQ",
	DIRECT_SHIP: "Directly shipping",
}

export const STAGE_LABELS: { [_ in ShopFulfillmentStage]: string } = {
	CANCELLED: "Cancelled",
	ORDERED: "Ordered, not yet shipped",
	ORDERED_TO_HQ: "Ordered to HQ",
	SENT_FOR_DELIVERY: "Sent for delivery",
	UNFULFILLED: "Unfulfilled",
}

/** What happens next at each stage, in the buyer's words – the stage name alone left "ordered to HQ" reading as if it were already on its way to the maker. */
export const STAGE_NEXT: { [_ in ShopFulfillmentStage]: string } = {
	CANCELLED: "",
	ORDERED: "Ordered from the supplier, on its way to us.",
	ORDERED_TO_HQ: "Ordered to HQ – it ships to you from there.",
	SENT_FOR_DELIVERY: "Sent for delivery.",
	UNFULFILLED: "Waiting for staff to order it.",
}
