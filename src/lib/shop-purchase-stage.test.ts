import { describe, expect, test } from "bun:test"
import { ShopFulfillmentStage as Stage } from "@/lib/enums"
import { advancedStage, orderCanAdvance, stageForPurchaseStatus } from "@/lib/shop-purchase-stage"

describe("stageForPurchaseStatus", () => {
	test("a placed purchase is ordered, and a shipped or delivered one is on its way", () => {
		expect(stageForPurchaseStatus("PLACED")).toBe(Stage.ORDERED)
		expect(stageForPurchaseStatus("SHIPPED")).toBe(Stage.SENT_FOR_DELIVERY)
		expect(stageForPurchaseStatus("DELIVERED")).toBe(Stage.SENT_FOR_DELIVERY)
	})

	test("a backorder or a cancellation leaves the order where it is", () => {
		expect(stageForPurchaseStatus("BACKORDERED")).toBeNull()
		expect(stageForPurchaseStatus("CANCELLED")).toBeNull()
	})
})

describe("advancedStage", () => {
	test("an order moves forward along the vendor path", () => {
		expect(advancedStage(Stage.UNFULFILLED, Stage.ORDERED)).toBe(Stage.ORDERED)
		expect(advancedStage(Stage.ORDERED, Stage.SENT_FOR_DELIVERY)).toBe(Stage.SENT_FOR_DELIVERY)
		expect(advancedStage(Stage.UNFULFILLED, Stage.SENT_FOR_DELIVERY)).toBe(Stage.SENT_FOR_DELIVERY)
	})

	test("an order never moves backwards, and a stage already there stays", () => {
		expect(advancedStage(Stage.SENT_FOR_DELIVERY, Stage.ORDERED)).toBeNull()
		expect(advancedStage(Stage.ORDERED, Stage.ORDERED)).toBeNull()
	})

	test("a stage outside the vendor path is never moved, and nothing moves to a null target", () => {
		expect(advancedStage(Stage.ORDERED_TO_HQ, Stage.SENT_FOR_DELIVERY)).toBeNull()
		expect(advancedStage(Stage.CANCELLED, Stage.ORDERED)).toBeNull()
		expect(advancedStage(Stage.UNFULFILLED, null)).toBeNull()
	})
})

describe("orderCanAdvance", () => {
	test("rejected and cancelled orders keep their stage", () => {
		expect(orderCanAdvance("PENDING")).toBe(true)
		expect(orderCanAdvance("ON_HOLD")).toBe(true)
		expect(orderCanAdvance("FULFILLED")).toBe(true)
		expect(orderCanAdvance("REJECTED")).toBe(false)
		expect(orderCanAdvance("CANCELLED")).toBe(false)
	})
})
