import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { capture, guardState, installRpcMocks, orpcCode } from "./test-mocks"

installRpcMocks()

const asked: unknown[] = []
await mock.module("@/lib/queries/review-history", () => ({
	listPastReviews: (...args: unknown[]) => {
		asked.push(args)
		return Promise.resolve({
			count: 1,
			items: [{ createdAt: new Date("2026-12-01T10:00:00.000Z"), id: "review-1", reversedAt: null }],
			nextCursor: null,
		})
	},
}))

const { appRouter } = await import("@/lib/rpc/router")
const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	guardState.refuse = false
	asked.length = 0
})

afterAll(() => {
	mock.restore()
})

test("listPastReviews passes the filters and the caller's own view, and returns times as ISO text", async () => {
	const page = await client.review.listPastReviews({ from: "2026-12-01T00:00:00Z", state: "reversed" })
	expect(page.items[0]).toMatchObject({ createdAt: "2026-12-01T10:00:00.000Z", reversedAt: null })
	expect(asked).toEqual([
		[
			{ from: new Date("2026-12-01T00:00:00Z"), mine: false, state: "reversed" },
			{ cursor: undefined, limit: 25 },
			expect.objectContaining({ displayName: "Admin" }),
		],
	])
})

test("listPastReviews refuses a caller its guard refuses", async () => {
	guardState.refuse = true
	expect(orpcCode(await capture(() => client.review.listPastReviews({})))).toBe("UNAUTHENTICATED")
	expect(asked).toEqual([])
})
