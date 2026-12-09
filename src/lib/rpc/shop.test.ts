import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { auditState, capture, dbState, installRpcMocks, orpcCode, shopState } from "./test-mocks"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	shopState.calls = []
	shopState.failCode = null
	auditState.entries = []
	dbState.shopOrders = [
		{
			...shopState.order,
			id: "order-1",
			placedAt: new Date("2026-01-01T00:00:00.000Z"),
		},
	]
	dbState.shopRegion = { active: true }
	dbState.userUpdates = []
})

afterAll(() => {
	mock.restore()
})

describe("shop reads", () => {
	test("listItems wires the access dates and drops the server-only country", async () => {
		const result = await client.shop.listItems()
		expect(result.access.closesAt).toBe("2026-03-01T00:00:00.000Z")
		expect(result.access.graceUntil).toBeNull()
		expect(result.regionId).toBe("eu")
		expect(result.items[0]?.id).toBe("item-1")
		expect("country" in result).toBe(false)
	})

	test("listOrders wires order dates to ISO strings", async () => {
		const page = await client.shop.listOrders({})
		expect(page.items[0]?.placedAt).toBe("2026-01-01T00:00:00.000Z")
		expect(page.items[0]?.id).toBe("order-1")
		expect(page.nextCursor).toBeNull()
	})

	test("listOrders refuses a cursor that is not one of ours", async () => {
		const err = await capture(() => client.shop.listOrders({ cursor: "not-a-cursor" }))
		expect(orpcCode(err)).toBe("INVALID_QUERY")
	})
})

describe("shop writes", () => {
	test("createOrder purchases under the idempotency key, audits, and wires the order dates", async () => {
		const created = await client.shop.createOrder({
			deliveryPreference: "SHIP",
			idempotencyKey: "key-12345678",
			quantity: 2,
			shopItemId: "item-1",
		})
		expect(created.order.placedAt).toBe("2026-01-01T00:00:00.000Z")
		expect(created.order.totalCredits).toBe(250)
		expect(shopState.calls).toEqual([
			{
				deliveryPreference: "SHIP",
				fn: "purchase",
				idempotencyKey: "key-12345678",
				note: null,
				quantity: 2,
				shopItemId: "item-1",
				userId: "user-admin",
			},
		])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_PLACE_ORDER"])
	})

	test("createOrder keeps the PURCHASE_LIMIT code the card branches on", async () => {
		shopState.failCode = "PURCHASE_LIMIT"
		const err = await capture(() =>
			client.shop.createOrder({
				deliveryPreference: "SHIP",
				idempotencyKey: "key-12345678",
				shopItemId: "item-1",
			}),
		)
		expect(orpcCode(err)).toBe("PURCHASE_LIMIT")
	})

	test("createOrder validation refuses a missing idempotency key before purchase", async () => {
		const err = await capture(() =>
			// @ts-expect-error the point is the runtime refusal of a malformed call the types forbid
			client.shop.createOrder({ deliveryPreference: "SHIP", shopItemId: "item-1" }),
		)
		expect(err).not.toBeNull()
		expect(shopState.calls).toEqual([])
	})

	test("cancelOrder audits the refund and passes the reason through", async () => {
		const cancelled = await client.shop.cancelOrder({ id: "order-1", reason: "changed my mind" })
		expect(cancelled.order.id).toBe("order-1")
		expect(shopState.calls).toEqual([
			{ fn: "cancelOrder", id: "order-1", reason: "changed my mind", userId: "user-admin" },
		])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_CANCEL_ORDER"])
	})

	test("changeDelivery passes the preference through", async () => {
		await client.shop.changeDelivery({ deliveryPreference: "GRANT_CARD", id: "order-1" })
		expect(shopState.calls).toEqual([
			{ deliveryPreference: "GRANT_CARD", fn: "changeDeliveryPreference", id: "order-1", userId: "user-admin" },
		])
	})

	test("setRegion stores an active region, and refuses unknown or inactive ones", async () => {
		expect(await client.shop.setRegion({ regionId: "eu" })).toEqual({ regionId: "eu" })
		expect(dbState.userUpdates).toEqual([{ shopRegionId: "eu" }])

		dbState.shopRegion = null
		expect(orpcCode(await capture(() => client.shop.setRegion({ regionId: "moon" })))).toBe("NOT_FOUND")

		dbState.shopRegion = { active: false }
		expect(orpcCode(await capture(() => client.shop.setRegion({ regionId: "eu" })))).toBe("CONFLICT")

		expect(await client.shop.setRegion({ regionId: null })).toEqual({ regionId: null })
	})
})
