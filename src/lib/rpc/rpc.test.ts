import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { fail } from "@/lib/api"
import { HttpError } from "@/lib/errors"
import type { Guard } from "@/lib/guards"
import { Role } from "@/lib/permissions"

/**
 * The RPC layer's own tests, run in-process against the real router.
 *
 * Guards and the grant-card/handoff library functions are mocked at the module boundary – the same seam
 * `scripts/test-setup.ts` uses for `server-only` – because the real ones resolve a session from `next/headers`
 * and read the database, neither of which exists under `bun test`. Everything between those seams is real: the
 * procedure builders, the guard middleware's refusal translation, the `HttpError` conversion, input validation,
 * and the HTTP handler's status mapping. What this does not cover is the handlers' business logic, which stays in
 * the library functions the verify scripts exercise.
 *
 * `mock.restore()` in `afterAll` keeps the module mocks from leaking into the test files that run after this one.
 */

const fakeUser = { email: "admin@example.com", id: "user-admin", image: null, name: "Admin", timezone: null }

const guardState = { refuse: false }
const allowGate = (): Guard => ({ penalty: "none", roles: [Role.ADMIN], user: fakeUser })
const refuseGate = (): Guard => ({ error: fail("UNAUTHENTICATED", "Sign in to continue") })
const resolveMock = () => Promise.resolve(guardState.refuse ? refuseGate() : allowGate())

void mock.module("@/lib/guards", () => ({
	isForeignWrite: (req: { method: string; headers: Headers }) => {
		if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return false
		const site = req.headers.get("sec-fetch-site")
		return site !== null && site !== "same-origin"
	},
	requireActiveSession: resolveMock,
	requirePermission: resolveMock,
	requireRole: resolveMock,
	requireSession: resolveMock,
	requireWritePermission: resolveMock,
	requireWriteRole: resolveMock,
}))

const handoffState = {
	claimResult: true,
	status: null as { state: "waiting"; expiresAt: Date } | { state: "expired" } | null,
}
void mock.module("@/lib/handoff", () => ({
	claimHandoff: () => Promise.resolve(handoffState.claimResult),
	createHandoff: () =>
		Promise.resolve({
			expiresAt: new Date("2026-01-01T00:10:00.000Z"),
			id: "handoff-1",
			token: "secret-token",
		}),
	getHandoffStatus: (id: string) => Promise.resolve(id === "missing" ? null : handoffState.status),
	HANDOFF_TTL_MINUTES: 10,
}))

const grantState = { calls: [] as { admin: { email: string; id: string }; fingerprint?: string }[] }
void mock.module("@/lib/grant-card-batch", () => ({
	createGrantCardBatch: (input: { admin: { email: string; id: string }; fingerprint: string }) => {
		grantState.calls.push(input)
		return Promise.resolve({ batchId: "batch-1", totalCents: 1234 })
	},
}))
void mock.module("@/lib/grant-card-export", () => ({
	createGrantCardExportBatch: (input: { admin: { email: string; id: string }; fingerprint: string }) => {
		grantState.calls.push(input)
		return Promise.reject(new HttpError("CONFLICT", "No approved project is ready for a card grant"))
	},
}))
void mock.module("@/lib/grant-card-process", () => ({
	processCardGrantBatch: () =>
		Promise.resolve({
			batch: { id: "batch-1" },
			outcomes: [],
			remaining: 0,
		}),
}))

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorMessage, rpcResult } = await import("@/lib/rpc/client")

const client = createRouterClient(appRouter, { context: {} })

/** The code a thrown ORPCError carries, so assertions narrow instead of asserting. */
function orpcCode(err: unknown): string | undefined {
	if (!(err instanceof ORPCError)) return undefined
	const code = String(err.code)
	return code
}

/** What a call threw, or null when it landed – the assertions below read better than nested try/catch. */
async function capture(call: () => Promise<unknown>): Promise<unknown> {
	try {
		await call()
		return null
	} catch (err) {
		return err
	}
}

beforeEach(() => {
	guardState.refuse = false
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
