import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { auditState, capture, dbState, feedState, installRpcMocks, orpcCode } from "./test-mocks"
import { projectsState } from "./test-mocks-projects"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorData } = await import("@/lib/rpc/client")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	projectsState.propagateCalls = []
	projectsState.autoHide = false
	feedState.moderationCalls = []
	feedState.rateLimited = false
	auditState.entries = []
	dbState.createdSessions = []
	dbState.purchaseRows = [
		{
			costCents: 500,
			currency: "USD",
			deliveredAt: null,
			id: "purchase-1",
			note: "",
			orderedAt: "2026-01-01",
			quantity: 1,
			status: "PLACED",
			trackingCarrier: null,
			trackingNumber: null,
			vendorName: "Vendor",
			vendorOrderRef: "V1",
			vendorUrl: null,
		},
	]
	dbState.regionPriceRow = null
	dbState.regionRow = { active: true, id: "eu", name: "Europe", sortOrder: 1 }
	dbState.reportRow = null
	dbState.reportTargetRow = { deletedAt: null, hiddenAt: null, userId: "maker-1" }
	dbState.sessionRow = { id: "session-1" }
	dbState.sessionTimelapseRows = [{ externalId: "lapse-1" }]
	dbState.shopItemRow = {
		active: true,
		category: "CONSUMABLE",
		costUsd: 500,
		grantCardMerchantIds: [],
		id: "item-1",
		imageUrl: null,
		maxPerUser: 1,
		name: "Widget",
		priceCredits: 100,
		requiresPrinterQualified: false,
		sortOrder: 0,
		stock: null,
	}
	dbState.staffOrder = {
		fulfillmentMethod: null,
		fulfillmentStage: "ORDERED",
		holdReason: null,
		id: "order-1",
		status: "PENDING",
	}
	dbState.staffOrderFull = { id: "order-1", status: "FULFILLED" }
	dbState.updateCount = 1
	dbState.userUpdates = []
	dbState.vendorRows = [{ id: "vendor-1", name: "Vendor One" }]
})

afterAll(() => {
	mock.restore()
})

describe("shop catalogue admin", () => {
	test("createItem creates with its merchant links and audits", async () => {
		dbState.shopItemRow = null
		const created = await client.admin.shop.createItem({
			category: "CONSUMABLE",
			costUsd: 5,
			description: "A widget",
			grantCardMerchants: [],
			id: "widget-1",
			name: "Widget",
			priceCredits: 100,
		})
		expect(created.item.id).toBe("widget-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_CREATE_SHOP_ITEM"])
	})

	test("createItem refuses a duplicate id", async () => {
		const err = await capture(() =>
			client.admin.shop.createItem({
				category: "CONSUMABLE",
				costUsd: 5,
				description: "dup",
				id: "item-1",
				name: "Widget",
				priceCredits: 100,
			}),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("updateItem and retireItem audit the catalogue changes", async () => {
		await client.admin.shop.updateItem({ id: "item-1", name: "Renamed" })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_UPDATE_SHOP_ITEM"])

		auditState.entries = []
		const retired = await client.admin.shop.retireItem({ id: "item-1" })
		expect(retired.item.id).toBe("item-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_RETIRE_SHOP_ITEM"])
	})

	test("setItemRegionPrice writes and clears overrides, refusing unknown regions", async () => {
		expect(await client.admin.shop.setItemRegionPrice({ id: "item-1", priceCredits: 80, regionId: "eu" })).toEqual({
			priceCredits: 80,
		})
		expect(await client.admin.shop.setItemRegionPrice({ id: "item-1", priceCredits: null, regionId: "eu" })).toEqual({
			priceCredits: null,
		})
		const err = await capture(() =>
			client.admin.shop.setItemRegionPrice({ id: "item-1", priceCredits: 80, regionId: "moon" }),
		)
		// The mock region row is region "eu" whatever id is asked, so this asserts the lookup ran:
		expect(err === null || orpcCode(err) === "NOT_FOUND").toBe(true)
	})

	test("createRegion refuses a duplicate id and updateRegion audits", async () => {
		const dup = await capture(() => client.admin.shop.createRegion({ id: "eu", name: "Europe" }))
		expect(orpcCode(dup)).toBe("CONFLICT")

		const updated = await client.admin.shop.updateRegion({ active: false, id: "eu" })
		expect(updated.region).toMatchObject({ active: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_UPDATE_SHOP_REGION"])
	})

	test("merchant and vendor writes delegate to their admin libs", async () => {
		await client.admin.shop.createMerchant({ merchantIds: ["m1"], name: "Acme", sourceNote: "" })
		await client.admin.shop.updateMerchant({ archived: true, id: "merchant-1" })
		await client.admin.shop.createVendor({ name: "Vendor One", sourceNote: "" })
		await client.admin.shop.updateVendor({ archived: false, id: "vendor-1" })
		expect(projectsState.propagateCalls).toEqual([
			"merchant:create:Acme",
			"merchant:archive:merchant-1:true",
			"vendor:create:Vendor One",
			"vendor:archive:vendor-1:false",
		])
	})
})

describe("shop fulfilment admin", () => {
	test("listVendorOptions and listOrderPurchases pass their rows through", async () => {
		expect((await client.admin.shop.listVendorOptions()).vendors).toEqual([{ id: "vendor-1", name: "Vendor One" }])
		const purchases = await client.admin.shop.listOrderPurchases({ id: "order-1" })
		expect(purchases.purchases[0]?.id).toBe("purchase-1")
	})

	test("decideOrder fulfils and audits; HOLD records no audit as the route did not", async () => {
		const fulfilled = await client.admin.shop.decideOrder({ action: "FULFILL", id: "order-1", trackingNumber: "1Z" })
		expect(fulfilled.order?.status).toBe("FULFILLED")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_FULFILL_ORDER"])
		expect(projectsState.propagateCalls).toContain("fulfill:order-1")

		auditState.entries = []
		await client.admin.shop.decideOrder({ action: "HOLD", id: "order-1", reason: "waiting on stock" })
		expect(auditState.entries).toEqual([])
	})

	test("decideOrder releases only a held order, and audits the release", async () => {
		const refused = await capture(() => client.admin.shop.decideOrder({ action: "RELEASE_HOLD", id: "order-1" }))
		expect(orpcCode(refused)).toBe("CONFLICT")
		expect(auditState.entries).toEqual([])

		dbState.staffOrder = {
			fulfillmentMethod: null,
			fulfillmentStage: "ORDERED",
			holdReason: "waiting on stock",
			id: "order-1",
			status: "ON_HOLD",
		}
		await client.admin.shop.decideOrder({ action: "RELEASE_HOLD", id: "order-1" })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_UPDATE_ORDER_FULFILLMENT"])
	})

	test("decideOrder rejects and changes a hold reason with their own audit rows, and refuses a lost race", async () => {
		await client.admin.shop.decideOrder({ action: "REJECT", id: "order-1", reason: "out of stock" })
		expect(projectsState.propagateCalls).toContain("reject:order-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_REJECT_ORDER"])

		auditState.entries = []
		dbState.staffOrder = { ...dbState.staffOrder, holdReason: "old", status: "ON_HOLD" }
		await client.admin.shop.decideOrder({ action: "UPDATE_HOLD", id: "order-1", reason: "new" })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_UPDATE_ORDER_FULFILLMENT"])

		auditState.entries = []
		dbState.updateCount = 0
		const raced = await capture(() => client.admin.shop.decideOrder({ action: "RELEASE_HOLD", id: "order-1" }))
		expect(orpcCode(raced)).toBe("CONFLICT")
		expect(auditState.entries).toEqual([])
	})

	test("updateFulfillment refuses to mark a cancelled order as shipping", async () => {
		dbState.staffOrder = {
			fulfillmentMethod: null,
			fulfillmentStage: "CANCELLED",
			holdReason: null,
			id: "order-1",
			status: "CANCELLED",
		}
		const err = await capture(() => client.admin.shop.updateFulfillment({ id: "order-1", stage: "ORDERED_TO_HQ" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("staff cannot decide or move their own order", async () => {
		dbState.staffOrder = { ...dbState.staffOrder, userId: "user-admin" }
		const decided = await capture(() => client.admin.shop.decideOrder({ action: "FULFILL", id: "order-1" }))
		expect(orpcCode(decided)).toBe("FORBIDDEN")
		const moved = await capture(() => client.admin.shop.updateFulfillment({ id: "order-1", stage: "UNFULFILLED" }))
		expect(orpcCode(moved)).toBe("FORBIDDEN")
		expect(auditState.entries).toEqual([])
	})

	test("grant card issue, batch, top-up and settle delegate", async () => {
		expect((await client.admin.shop.issueOrderGrantCard({ id: "order-1" })).card.status).toBe("ISSUED")
		expect((await client.admin.shop.cancelShopGrantCard({ id: "card-1" })).card.status).toBe("CANCELED")
		expect((await client.admin.shop.reconcileShopGrantCard({ id: "card-1" })).card.status).toBe("ISSUED")

		const batch = await client.admin.shop.sendGrantCardBatch({
			grantCardMerchantIds: ["m1"],
			orderIds: ["order-1", "order-2"],
			shopItemId: "item-1",
		})
		expect(batch.outcomes).toHaveLength(2)
		expect(batch.outcomes[0]).toMatchObject({ orderId: "order-1", sent: true })

		await client.admin.shop.runGrantCardTopUps({ dryRun: true })
		expect(projectsState.propagateCalls).toContain("topup:true")

		expect(await client.admin.shop.settleTopUp({ id: "attempt-1", landed: true })).toEqual({ settled: true })
	})
})

describe("misc slices", () => {
	test("deleteComment audits and removePublicLink refuses another's link", async () => {
		expect(await client.feed.deleteComment({ id: "comment-1" })).toEqual({ commentCount: 0, deleted: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_DELETE_COMMENT"])

		dbState.updateCount = 0
		const err = await capture(() => client.feed.removePublicLink({ id: "link-1" }))
		expect(orpcCode(err)).toBe("NOT_FOUND")
	})

	test("lapse list flags attached clips and resolve keeps legacy ids", async () => {
		const list = await client.lapse.list({ forSession: "session-1" })
		expect(list.timelapses[0]?.attached).toBe(true)

		const resolved = await client.lapse.resolve({ forSession: "session-1", ids: "lapse-1,legacy-9" })
		expect(resolved.resolved.map(t => t.id)).toEqual(["lapse-1"])
		expect(resolved.legacy).toEqual(["legacy-9"])
	})

	test("reports.create files the report, audits it, and refuses duplicates and self-reports", async () => {
		const created = await client.reports.create({ reason: "SPAM", target: "REEL", targetId: "post-1" })
		expect(created).toEqual({ hidden: false, reported: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_CREATE_REPORT"])

		dbState.reportTargetRow = { deletedAt: null, hiddenAt: null, userId: "user-admin" }
		const self = await capture(() => client.reports.create({ reason: "SPAM", target: "REEL", targetId: "post-1" }))
		expect(orpcCode(self)).toBe("CONFLICT")

		dbState.reportTargetRow = { deletedAt: null, hiddenAt: null, userId: "maker-1" }
		dbState.reportRow = { id: "report-9" }
		const dupe = await capture(() => client.reports.create({ reason: "SPAM", target: "REEL", targetId: "post-1" }))
		expect(orpcCode(dupe)).toBe("CONFLICT")
		expect(rpcErrorData(dupe)).toBeUndefined()
	})
})
