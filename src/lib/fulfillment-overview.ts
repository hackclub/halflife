import { ShopDeliveryPreference, ShopFulfillmentStage, ShopOrderStatus } from "@/lib/enums"
import { calendarDay, DAY_MS, eachDayBetween } from "@/lib/time"

/** The order fields the overview reads, parsed from the database. Orders are the fulfilment sheet's set: rejected ones are left out before this runs. */
export interface OverviewOrder {
	cancelledAt: Date | null
	deliveryPreference: ShopDeliveryPreference | null
	fulfilledAt: Date | null
	fulfillmentStage: ShopFulfillmentStage
	itemName: string
	placedAt: Date
	quantity: number
	status: ShopOrderStatus
	/** Per unit, in USD. Null when neither the order nor its item has a price, and such an order adds nothing to a total rather than failing it. */
	unitCostUsd: number | null
}

export interface OverviewDay {
	cancelled: number
	day: string
	fulfilled: number
	placed: number
}

export interface OverviewItem {
	fulfilled: number
	name: string
	open: number
	openValueUsd: number
}

export interface OverviewStage {
	count: number
	stage: ShopFulfillmentStage
}

export interface FulfillmentOverview {
	/** Open orders by how long they have waited since they were placed: under a day, 1-3 days, 3-7 days, a week or more. */
	ages: [number, number, number, number]
	/** The last 28 program-timezone days, oldest first, today included, so a quiet day reads as a zero. */
	daily: OverviewDay[]
	/** Open orders by the buyer's choice. `notChosen` is an order placed before the question was asked. */
	delivery: { grantCard: number; notChosen: number; ship: number }
	items: OverviewItem[]
	/** Median placed-to-fulfilled time for orders fulfilled in the last 30 days, or null for none. */
	medianFulfilMs: number | null
	openValueUsd: number
	/** Open orders by where they stand in fulfilment. */
	stages: OverviewStage[]
	totals: { cancelled: number; fulfilled: number; onHold: number; pending: number }
}

/** Days of the per-day chart, and the window the median turnaround is read over. */
export const OVERVIEW_DAYS = 28
const TURNAROUND_DAYS = 30

/** The stages an open order can be in, in the order they happen. */
const OPEN_STAGES = [
	ShopFulfillmentStage.UNFULFILLED,
	ShopFulfillmentStage.ORDERED,
	ShopFulfillmentStage.ORDERED_TO_HQ,
	ShopFulfillmentStage.SENT_FOR_DELIVERY,
] as const

/** Pending and on hold: the orders still waiting on staff. */
const isOpen = (order: OverviewOrder): boolean =>
	order.status === ShopOrderStatus.PENDING || order.status === ShopOrderStatus.ON_HOLD

const orderValueUsd = (order: OverviewOrder): number => (order.unitCostUsd ?? 0) * order.quantity

/** Which age bucket a wait falls in, as an index into the four buckets. */
const ageBucket = (wait: number): 0 | 1 | 2 | 3 =>
	wait < DAY_MS ? 0 : wait < 3 * DAY_MS ? 1 : wait < 7 * DAY_MS ? 2 : 3

/** The middle value, or null for none. */
function median(values: number[]): number | null {
	if (values.length === 0) return null
	const sorted = values.toSorted((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/**
 * The fulfilment queue as it stands, and how it has been moving: what is waiting and for how long, where it is in fulfilment, how buyers chose to receive it, the per-day flow, and which items the open orders are for.
 *
 * The per-day counts are read in the program's timezone, so a day here is the same day the review charts show. Each order counts on the day it was placed, on the day it was fulfilled and on the day it was cancelled, so one order can appear on up to three days.
 */
export function buildFulfillmentOverview(
	orders: readonly OverviewOrder[],
	now: Date,
	timeZone: string,
): FulfillmentOverview {
	const nowMs = now.getTime()
	const open = orders.filter(isOpen)

	const ages: [number, number, number, number] = [0, 0, 0, 0]
	for (const order of open) ages[ageBucket(nowMs - order.placedAt.getTime())] += 1

	const dayKeys = eachDayBetween(
		calendarDay(new Date(nowMs - (OVERVIEW_DAYS - 1) * DAY_MS), timeZone),
		calendarDay(now, timeZone),
	)
	const daily: OverviewDay[] = dayKeys.map(day => ({ cancelled: 0, day, fulfilled: 0, placed: 0 }))
	const byDay = new Map(daily.map(row => [row.day, row]))
	const count = (at: Date | null, key: "cancelled" | "fulfilled" | "placed") => {
		if (!at) return
		const row = byDay.get(calendarDay(at, timeZone))
		if (row) row[key] += 1
	}
	for (const order of orders) {
		count(order.placedAt, "placed")
		count(order.fulfilledAt, "fulfilled")
		count(order.cancelledAt, "cancelled")
	}

	const turnarounds: number[] = []
	for (const order of orders) {
		if (!order.fulfilledAt) continue
		if (order.fulfilledAt.getTime() < nowMs - TURNAROUND_DAYS * DAY_MS) continue
		turnarounds.push(order.fulfilledAt.getTime() - order.placedAt.getTime())
	}

	const itemTotals = new Map<string, { fulfilled: number; open: number; openValueUsd: number }>()
	for (const order of orders) {
		const item = itemTotals.get(order.itemName) ?? { fulfilled: 0, open: 0, openValueUsd: 0 }
		if (order.status === ShopOrderStatus.FULFILLED) item.fulfilled += 1
		if (isOpen(order)) {
			item.open += 1
			item.openValueUsd += orderValueUsd(order)
		}
		itemTotals.set(order.itemName, item)
	}
	const items = [...itemTotals]
		.map(([name, item]) => ({ name, ...item }))
		.toSorted((a, b) => b.open - a.open || b.fulfilled - a.fulfilled || a.name.localeCompare(b.name))

	return {
		ages,
		daily,
		delivery: {
			grantCard: open.filter(order => order.deliveryPreference === ShopDeliveryPreference.GRANT_CARD).length,
			notChosen: open.filter(order => order.deliveryPreference === null).length,
			ship: open.filter(order => order.deliveryPreference === ShopDeliveryPreference.SHIP).length,
		},
		items,
		medianFulfilMs: median(turnarounds),
		openValueUsd: open.reduce((sum, order) => sum + orderValueUsd(order), 0),
		stages: OPEN_STAGES.map(stage => ({ count: open.filter(order => order.fulfillmentStage === stage).length, stage })),
		totals: {
			cancelled: orders.filter(order => order.status === ShopOrderStatus.CANCELLED).length,
			fulfilled: orders.filter(order => order.status === ShopOrderStatus.FULFILLED).length,
			onHold: orders.filter(order => order.status === ShopOrderStatus.ON_HOLD).length,
			pending: orders.filter(order => order.status === ShopOrderStatus.PENDING).length,
		},
	}
}
