import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { capture, grantState, guardState, handoffState, installRpcMocks, orpcCode } from "./test-mocks"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorMessage, rpcResult } = await import("@/lib/rpc/client")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	guardState.refuse = false
	guardState.roles = undefined
	grantState.calls = []
	handoffState.claimResult = true
	handoffState.status = { expiresAt: new Date("2026-01-01T00:10:00.000Z"), state: "waiting" }
})

afterAll(() => {
	mock.restore()
})

describe("handoff procedures", () => {
	test("mint returns the code details with an ISO expiry", async () => {
		const minted = await client.handoff.mint()
		expect(minted.id).toBe("handoff-1")
		expect(minted.expiresAt).toBe("2026-01-01T00:10:00.000Z")
		expect(minted.url).toContain("/r/secret-token")
		expect(minted.qrSvg).toContain("<svg")
	})

	test("poll maps the waiting state to an ISO expiry", async () => {
		const status = await client.handoff.poll({ id: "handoff-1" })
		expect(status).toEqual({ expiresAt: "2026-01-01T00:10:00.000Z", state: "waiting" })
	})

	test("poll of an unknown handoff is the NOT_FOUND refusal the route sent", async () => {
		const err = await capture(() => client.handoff.poll({ id: "missing" }))
		expect(err).toBeInstanceOf(ORPCError)
		expect(orpcCode(err)).toBe("NOT_FOUND")
		expect(err instanceof Error ? err.message : "").toBe("No such handoff")
	})

	test("claim reports the claim, and refuses an unknown handoff", async () => {
		expect(await client.handoff.claim({ id: "handoff-1" })).toEqual({ claimed: true })
		handoffState.claimResult = false
		const err = await capture(() => client.handoff.claim({ id: "handoff-1" }))
		expect(orpcCode(err)).toBe("NOT_FOUND")
	})

	test("input validation runs before the handler", async () => {
		const err = await capture(() => client.handoff.poll({ id: "" }))
		expect(err).not.toBeNull()
	})

	test("a refused guard becomes the refusal it built, code and message", async () => {
		guardState.refuse = true
		const err = await capture(() => client.handoff.mint())
		expect(err).toBeInstanceOf(ORPCError)
		expect(orpcCode(err)).toBe("UNAUTHENTICATED")
		expect(err instanceof Error ? err.message : "").toBe("Sign in to continue")
	})
})

describe("grant-card procedures", () => {
	test("createBatch hands the gate's admin and the fingerprint to the library", async () => {
		const created = await client.admin.grantCards.createBatch({ fingerprint: "f".repeat(64) })
		expect(created).toEqual({ batchId: "batch-1", totalCents: 1234 })
		expect(grantState.calls).toEqual([
			{ admin: { email: "admin@example.com", id: "user-admin" }, fingerprint: "f".repeat(64) },
		])
	})

	test("createBatch refuses a fingerprint of the wrong length before the handler", async () => {
		const err = await capture(() => client.admin.grantCards.createBatch({ fingerprint: "short" }))
		expect(err).not.toBeNull()
		expect(grantState.calls).toEqual([])
	})

	test("a library HttpError keeps its code and message across the boundary", async () => {
		const err = await capture(() => client.admin.grantCards.createExport({ fingerprint: "f".repeat(64) }))
		expect(err).toBeInstanceOf(ORPCError)
		expect(orpcCode(err)).toBe("CONFLICT")
		expect(err instanceof Error ? err.message : "").toBe("No approved project is ready for a card grant")
	})

	test("processBatch returns the round the client loops on", async () => {
		const round = await client.admin.grantCards.processBatch({ id: "batch-1" })
		expect(round.remaining).toBe(0)
		expect(round.outcomes).toEqual([])
	})
})

function rpcRequest(path: string, headers: { [_: string]: string } = {}): Request {
	return new Request(`http://localhost/api/rpc/${path}`, {
		body: JSON.stringify({ json: { id: "handoff-1" } }),
		headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
		method: "POST",
	})
}

describe("the HTTP handler", () => {
	const handler = new RPCHandler(appRouter, {
		errorStatuses: { FORBIDDEN: 403, NOT_FOUND: 404, UNAUTHENTICATED: 401 },
	})

	test("a poll over HTTP answers 200 with the payload", async () => {
		const request = rpcRequest("handoff/poll")
		const { matched, response } = await handler.handle(request, {
			context: { request },
			prefix: "/api/rpc",
		})
		expect(matched).toBe(true)
		expect(response?.status).toBe(200)
		const body = await response?.text()
		expect(body).toContain("waiting")
	})

	test("a cross-site write is refused before the session resolves", async () => {
		const request = rpcRequest("handoff/poll", { "sec-fetch-site": "cross-site" })
		const { matched, response } = await handler.handle(request, {
			context: { request },
			prefix: "/api/rpc",
		})
		expect(matched).toBe(true)
		expect(response?.status).toBe(403)
	})

	test("an unknown procedure does not match", async () => {
		const request = rpcRequest("nope/nope")
		const { matched } = await handler.handle(request, { context: { request }, prefix: "/api/rpc" })
		expect(matched).toBe(false)
	})
})

describe("the client adapter", () => {
	test("rpcResult carries a landed call's data", async () => {
		const result = await rpcResult(() => Promise.resolve(42))
		expect(result).toEqual({ data: 42, ok: true })
	})

	test("rpcResult reduces a refusal to the server's message", async () => {
		const result = await rpcResult(() =>
			Promise.reject(new ORPCError("CONFLICT", { message: "No approved project is ready for a card grant" })),
		)
		expect(result).toEqual({ message: "No approved project is ready for a card grant", ok: false })
	})

	test("rpcErrorMessage falls back when the error carries no message", () => {
		expect(rpcErrorMessage(null, "Fallback")).toBe("Fallback")
		expect(rpcErrorMessage("not an error", "Fallback")).toBe("Fallback")
	})
})
