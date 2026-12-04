import {
	ShopFulfillmentStage,
	ShopOrderStatus,
	ShopPurchaseStatus,
	type ShopFulfillmentStage as Stage,
} from "@/lib/enums"

/**
 * The stage a vendor purchase's status moves its orders to. Backordered and cancelled purchases don't move an order: a backorder is flagged on the purchase, and a cancelled purchase must not claim goods are on their way.
 */
export function stageForPurchaseStatus(status: string): Stage | null {
	if (status === ShopPurchaseStatus.PLACED) return ShopFulfillmentStage.ORDERED
	if (status === ShopPurchaseStatus.SHIPPED || status === ShopPurchaseStatus.DELIVERED)
		return ShopFulfillmentStage.SENT_FOR_DELIVERY
	return null
}

/** How far along the way an order's stage is. Stages that aren't part of the vendor path have no rank, so they're never moved. */
const RANK: { [stage: string]: number } = {
	[ShopFulfillmentStage.UNFULFILLED]: 0,
	[ShopFulfillmentStage.ORDERED]: 1,
	[ShopFulfillmentStage.SENT_FOR_DELIVERY]: 2,
}

/**
 * The stage to move an order to, or null when it stays put. Only forward moves count, so a late or corrected purchase never sends an order back: a SHIPPED order that a later PLACED purchase touches stays shipped.
 */
export function advancedStage(current: string, target: Stage | null): Stage | null {
	if (target === null) return null
	const from = RANK[current]
	const to = RANK[target]
	if (from === undefined || to === undefined) return null
	return to > from ? target : null
}

/** An order that is no longer going ahead keeps its stage: a rejected or cancelled order has nothing to advance. */
export function orderCanAdvance(status: string): boolean {
	return status !== ShopOrderStatus.REJECTED && status !== ShopOrderStatus.CANCELLED
}
