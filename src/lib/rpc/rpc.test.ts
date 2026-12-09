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

const feedState = {
	comment: {
		author: { id: "user-other", image: null, name: "Other" },
		body: "nice build",
		createdAt: new Date("2026-01-01T00:00:00.000Z"),
		id: "comment-1",
		mine: false,
	},
	createdPostInputs: [] as { [_: string]: unknown }[],
	owedError: null as HttpError | null,
	rateLimited: false,
}

const feedPost = {
	author: { id: "user-other", image: null, name: "Other", streak: 3 },
	caption: "hello",
	commentCount: 1,
	durationSeconds: 12,
	height: null,
	id: "post-1",
	kind: "PROGRESS" as const,
	likeCount: 2,
	likedByMe: false,
	pinned: false,
	project: null,
	publishedAt: new Date("2026-01-01T00:00:00.000Z"),
	thumbnailUrl: null,
	videoUrl: "https://example.test/post-1.mp4",
	viewCount: 4,
	width: null,
}

void mock.module("@/lib/api", () => ({
	rateLimitedInMemory: () => feedState.rateLimited,
}))

void mock.module("@/lib/feed", () => ({
	addComment: () => Promise.resolve(feedState.comment),
	createPost: (input: { [_: string]: unknown }) => {
		feedState.createdPostInputs.push(input)
		return Promise.resolve(feedPost)
	},
	deleteOwnPost: () => Promise.resolve(),
	getComments: () => Promise.resolve({ items: [feedState.comment], nextCursor: null }),
	getFeed: () => Promise.resolve({ items: [feedPost], leading: [], nextCursor: null }),
	recordView: () => Promise.resolve(3),
	setLike: () => Promise.resolve({ likeCount: 7, likedByMe: true }),
}))

const auditState = { entries: [] as { action: string; metadata?: unknown }[] }
void mock.module("@/lib/audit", () => ({
	AuditAction: {
		USER_COMMENT_POST: "USER_COMMENT_POST",
		USER_CREATE_POST: "USER_CREATE_POST",
		USER_CREATE_POST_FAILED: "USER_CREATE_POST_FAILED",
		USER_DELETE_POST: "USER_DELETE_POST",
	},
	logAudit: (entry: { action: string; metadata?: unknown }) => {
		auditState.entries.push(entry)
		return Promise.resolve()
	},
}))

const reelState = { lockReason: null as string | null }
void mock.module("@/lib/reel-gate", () => ({
	assertNoOwedReel: () => (feedState.owedError ? Promise.reject(feedState.owedError) : Promise.resolve()),
	reelLockReason: () => Promise.resolve(reelState.lockReason),
}))

void mock.module("@/lib/public-reels", () => ({
	PLATFORM_INFO: {
		INSTAGRAM: { label: "Instagram" },
		TIKTOK: { label: "TikTok" },
		X: { label: "X" },
		YOUTUBE: { label: "YouTube" },
	},
	readPublicReelLink: (platform: string, url: string) =>
		url.includes("bad") ? { error: `That ${platform} link is not valid` } : { url },
}))

const dbState = {
	createdLinks: [] as { [_: string]: unknown }[],
	post: null as { checkpointKey: string | null; id: string; themeProjectId: string | null } | null,
	reels: [] as { [_: string]: unknown }[],
}
void mock.module("@/lib/prisma8", () => ({
	default: {
		orm: {
			public: {
				Post: {
					where: () => ({
						orderBy: () => ({
							select: () => ({ all: () => Promise.resolve(dbState.reels) }),
						}),
						select: () => ({ first: () => Promise.resolve(dbState.post) }),
					}),
				},
				PublicReel: {
					createAll: (rows: { [_: string]: unknown }[]) => {
						dbState.createdLinks.push(...rows)
						return Promise.resolve()
					},
					where: () => ({ select: () => ({ all: () => Promise.resolve([]) }) }),
				},
			},
		},
	},
}))

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorData, rpcErrorMessage, rpcResult } = await import("@/lib/rpc/client")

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
	feedState.createdPostInputs = []
	feedState.owedError = null
	feedState.rateLimited = false
	auditState.entries = []
	reelState.lockReason = null
	dbState.createdLinks = []
	dbState.post = { checkpointKey: "w1-reel-2", id: "post-1", themeProjectId: "project-1" }
	dbState.reels = [
		{
			caption: "mine",
			createdAt: "2026-01-01 00:00:00",
			durationSeconds: 12,
			id: "post-9",
			objectKey: "posts/u/9.mp4",
			thumbnailKey: null,
		},
	]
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

describe("feed procedures", () => {
	test("list maps feed dates to ISO strings on the wire", async () => {
		const page = await client.feed.list({ limit: 5 })
		expect(page.items[0]?.publishedAt).toBe("2026-01-01T00:00:00.000Z")
		expect(page.items[0]?.id).toBe("post-1")
	})

	test("listComments maps comment dates to ISO strings", async () => {
		const page = await client.feed.listComments({ id: "post-1", limit: 20 })
		expect(page.items[0]?.createdAt).toBe("2026-01-01T00:00:00.000Z")
	})

	test("createPost audits the success and returns the wire post", async () => {
		const created = await client.feed.createPost({
			caption: "hello",
			checkpointKey: "w1-reel-2",
			objectKey: "posts/user-admin/x.mp4",
		})
		expect(created.post.publishedAt).toBe("2026-01-01T00:00:00.000Z")
		expect(feedState.createdPostInputs[0]?.checkpointKey).toBe("w1-reel-2")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_CREATE_POST"])
	})

	test("createPost records the refusal, checkpoint key included, then rethrows it", async () => {
		feedState.owedError = new HttpError("REEL_OWED", "That reel is still owed")
		const err = await capture(() =>
			client.feed.createPost({
				caption: "hello",
				checkpointKey: "w1-reel-2",
				objectKey: "posts/user-admin/x.mp4",
			}),
		)
		expect(orpcCode(err)).toBe("REEL_OWED")
		const refusal = auditState.entries.find(e => e.action === "USER_CREATE_POST_FAILED")
		expect(refusal?.metadata).toMatchObject({ checkpointKey: "w1-reel-2", code: "REEL_OWED" })
	})

	test("setLike and recordView return their counts", async () => {
		expect(await client.feed.setLike({ id: "post-1", liked: true })).toEqual({
			likeCount: 7,
			likedByMe: true,
		})
		expect(await client.feed.recordView({ id: "post-1" })).toEqual({ viewCount: 3 })
	})

	test("createComment honours the rate limit and audits a landed comment", async () => {
		feedState.rateLimited = true
		const refused = await capture(() => client.feed.createComment({ body: "hi", id: "post-1" }))
		expect(orpcCode(refused)).toBe("RATE_LIMITED")

		feedState.rateLimited = false
		const created = await client.feed.createComment({ body: "hi", id: "post-1" })
		expect(created.comment.createdAt).toBe("2026-01-01T00:00:00.000Z")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_COMMENT_POST"])
	})

	test("deletePost refuses a locked reel and a missing post, and audits a deletion", async () => {
		reelState.lockReason = "This week is in review"
		const locked = await capture(() => client.feed.deletePost({ id: "post-1" }))
		expect(orpcCode(locked)).toBe("PHASE_LOCKED")

		reelState.lockReason = null
		dbState.post = null
		const missing = await capture(() => client.feed.deletePost({ id: "post-1" }))
		expect(orpcCode(missing)).toBe("NOT_FOUND")

		dbState.post = { checkpointKey: null, id: "post-1", themeProjectId: null }
		expect(await client.feed.deletePost({ id: "post-1" })).toEqual({ deleted: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_DELETE_POST"])
	})

	test("addPublicLinks refuses a reel that is not the caller's, and names bad links by field", async () => {
		dbState.post = null
		const missing = await capture(() =>
			client.feed.addPublicLinks({ id: "post-1", links: [{ platform: "INSTAGRAM", url: "https://x.test/good" }] }),
		)
		expect(orpcCode(missing)).toBe("NOT_FOUND")

		dbState.post = { checkpointKey: null, id: "post-1", themeProjectId: "project-1" }
		const refused = await capture(() =>
			client.feed.addPublicLinks({
				id: "post-1",
				links: [
					{ platform: "INSTAGRAM", url: "https://x.test/bad" },
					{ platform: "TIKTOK", url: "https://x.test/good" },
				],
			}),
		)
		expect(orpcCode(refused)).toBe("VALIDATION_FAILED")
		expect(rpcErrorData(refused)).toMatchObject({ fields: { INSTAGRAM: "That INSTAGRAM link is not valid" } })
		expect(dbState.createdLinks).toEqual([])
	})

	test("addPublicLinks saves the links that passed", async () => {
		const saved = await client.feed.addPublicLinks({
			id: "post-1",
			links: [{ platform: "TIKTOK", url: "https://x.test/good" }],
		})
		expect(saved).toEqual({ saved: 1 })
		expect(dbState.createdLinks).toHaveLength(1)
		expect(dbState.createdLinks[0]?.postId).toBe("post-1")
	})

	test("listMySubmissionReels returns ISO dates and rejects a non-submission key", async () => {
		const page = await client.feed.listMySubmissionReels({ checkpointKey: "w1-reel-submission" })
		expect(page.reels[0]?.id).toBe("post-9")
		expect(page.reels[0]?.createdAt).toBe("2026-01-01T00:00:00.000Z")

		const err = await capture(() => client.feed.listMySubmissionReels({ checkpointKey: "w1-reel-2" }))
		expect(err).not.toBeNull()
	})
})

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
