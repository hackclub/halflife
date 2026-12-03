import { describe, expect, test } from "bun:test"
import { ShopDeliveryPreference, ShopFulfillmentStage, ShopOrderStatus } from "@/lib/enums"
import { buildFulfillmentOverview, OVERVIEW_DAYS, type OverviewOrder } from "@/lib/fulfillment-overview"
import { DAY_MS } from "@/lib/time"

const NOW = new Date("2026-12-03T12:00:00Z")
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS)

const order = (overrides: Partial<OverviewOrder> = {}): OverviewOrder => {
	const itemName = overrides.itemName ?? "Sticker sheet"
	return {
		cancelledAt: null,
		deliveryPreference: ShopDeliveryPreference.SHIP,
		fulfilledAt: null,
		fulfillmentStage: ShopFulfillmentStage.UNFULFILLED,
		itemId: `item-${itemName}`,
		itemName,
		placedAt: ago(0.5),
		quantity: 1,
		status: ShopOrderStatus.PENDING,
		unitCostUsd: 4,
		...overrides,
	}
}

describe("buildFulfillmentOverview", () => {
	test("buckets open orders by how long they have waited", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ placedAt: ago(0.2) }),
				order({ placedAt: ago(2) }),
				order({ placedAt: ago(5) }),
				order({ placedAt: ago(9) }),
				order({ fulfilledAt: ago(1), placedAt: ago(9), status: ShopOrderStatus.FULFILLED }),
			],
			NOW,
		)
		expect(overview.ages).toEqual([1, 1, 1, 1])
	})

	test("splits fulfilled and open orders by delivery choice, and counts the stage split over open orders", () => {
		const overview = buildFulfillmentOverview(
			[
				order({
					deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
					fulfillmentStage: ShopFulfillmentStage.ORDERED,
				}),
				order({ deliveryPreference: null, status: ShopOrderStatus.ON_HOLD }),
				order({
					deliveryPreference: ShopDeliveryPreference.SHIP,
					fulfillmentStage: ShopFulfillmentStage.SENT_FOR_DELIVERY,
				}),
				order({
					deliveryPreference: ShopDeliveryPreference.GRANT_CARD,
					fulfilledAt: ago(1),
					fulfillmentStage: ShopFulfillmentStage.SENT_FOR_DELIVERY,
					status: ShopOrderStatus.FULFILLED,
				}),
			],
			NOW,
		)
		expect(overview.delivery).toEqual({
			grantCard: { fulfilled: 1, open: 1 },
			notChosen: { fulfilled: 0, open: 1 },
			ship: { fulfilled: 0, open: 1 },
		})
		expect(overview.stages.map(s => s.count)).toEqual([1, 1, 0, 1])
		expect(overview.stages.map(s => s.stage)).toEqual([
			ShopFulfillmentStage.UNFULFILLED,
			ShopFulfillmentStage.ORDERED,
			ShopFulfillmentStage.ORDERED_TO_HQ,
			ShopFulfillmentStage.SENT_FOR_DELIVERY,
		])
	})

	test("values open orders by unit cost times quantity, and counts an unpriced order as nothing", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ quantity: 3, unitCostUsd: 4 }),
				order({ unitCostUsd: null }),
				order({ fulfilledAt: ago(1), status: ShopOrderStatus.FULFILLED, unitCostUsd: 100 }),
			],
			NOW,
		)
		expect(overview.openValueUsd).toBe(12)
	})

	test("lists items by open orders first, with their fulfilled count", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ itemName: "Stickers" }),
				order({ itemName: "Stickers" }),
				order({ fulfilledAt: ago(1), itemName: "Stickers", status: ShopOrderStatus.FULFILLED }),
				order({ fulfilledAt: ago(1), itemName: "Printer", status: ShopOrderStatus.FULFILLED }),
				order({ fulfilledAt: ago(1), itemName: "Printer", status: ShopOrderStatus.FULFILLED }),
				order({ itemName: "Badge" }),
			],
			NOW,
		)
		expect(overview.items.map(i => [i.name, i.open, i.fulfilled])).toEqual([
			["Stickers", 2, 1],
			["Badge", 1, 0],
			["Printer", 0, 2],
		])
	})

	test("keeps two items with the same name apart by their ID", () => {
		const overview = buildFulfillmentOverview(
			[order({ itemId: "a", itemName: "Sticker" }), order({ itemId: "b", itemName: "Sticker" })],
			NOW,
		)
		expect(overview.items.map(i => [i.id, i.open])).toEqual([
			["a", 1],
			["b", 1],
		])
	})

	test("buckets open orders by whole UTC days back from today", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ placedAt: new Date("2026-12-03T00:01:00Z") }),
				order({ placedAt: new Date("2026-12-02T23:59:00Z") }),
				order({ placedAt: new Date("2026-11-30T12:00:00Z") }),
				order({ placedAt: new Date("2026-11-29T23:59:00Z") }),
				order({ placedAt: new Date("2026-11-26T00:00:00Z") }),
			],
			NOW,
		)
		// Today, yesterday, three and four days ago (both 3-6), and a week ago (7+).
		expect(overview.ages).toEqual([1, 1, 2, 1])
	})

	test("takes the median turnaround of orders fulfilled in the last 30 days only", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ fulfilledAt: ago(1), placedAt: ago(4), status: ShopOrderStatus.FULFILLED }),
				order({ fulfilledAt: ago(7), placedAt: ago(10), status: ShopOrderStatus.FULFILLED }),
				order({ fulfilledAt: ago(60), placedAt: ago(100), status: ShopOrderStatus.FULFILLED }),
			],
			NOW,
		)
		// Three days and three days: the two in the window are 3d and 3d, the old one (40d) is left out.
		expect(overview.medianFulfilMs).toBe(3 * DAY_MS)
	})

	test("has no median when nothing was fulfilled in the window", () => {
		expect(buildFulfillmentOverview([order()], NOW).medianFulfilMs).toBeNull()
	})

	test("lays out the last 28 days oldest first and counts each order on the day it moved", () => {
		const overview = buildFulfillmentOverview(
			[
				order({ placedAt: ago(0.1) }),
				order({ fulfilledAt: ago(0.1), placedAt: ago(2), status: ShopOrderStatus.FULFILLED }),
				order({ cancelledAt: ago(2), placedAt: ago(3), status: ShopOrderStatus.CANCELLED }),
				order({ fulfilledAt: ago(59), placedAt: ago(60), status: ShopOrderStatus.FULFILLED }),
			],
			NOW,
		)
		expect(overview.daily).toHaveLength(OVERVIEW_DAYS)
		expect(overview.daily.at(0)?.day).toBe("2026-11-06")
		expect(overview.daily.at(-1)).toEqual({ cancelled: 0, day: "2026-12-03", fulfilled: 1, placed: 1 })
		expect(overview.daily.find(d => d.day === "2026-12-01")).toEqual({
			cancelled: 1,
			day: "2026-12-01",
			fulfilled: 0,
			placed: 1,
		})
		// The order from 60 days ago is outside the window, so nothing lands on any day for it.
		expect(overview.daily.reduce((n, d) => n + d.fulfilled, 0)).toBe(1)
	})

	test("totals every order by its status", () => {
		const overview = buildFulfillmentOverview(
			[
				order(),
				order({ status: ShopOrderStatus.ON_HOLD }),
				order({ fulfilledAt: ago(1), status: ShopOrderStatus.FULFILLED }),
				order({ cancelledAt: ago(1), status: ShopOrderStatus.CANCELLED }),
			],
			NOW,
		)
		expect(overview.totals).toEqual({ cancelled: 1, fulfilled: 1, onHold: 1, pending: 1 })
	})

	test("is empty rather than failing when there are no orders", () => {
		const overview = buildFulfillmentOverview([], NOW)
		expect(overview.ages).toEqual([0, 0, 0, 0])
		expect(overview.items).toEqual([])
		expect(overview.openValueUsd).toBe(0)
		expect(overview.daily.every(d => d.placed === 0)).toBe(true)
	})
})
