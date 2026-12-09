import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { HttpError } from "@/lib/errors"
import { auditState, capture, dbState, feedState, guardState, installRpcMocks, orpcCode, reelState } from "./test-mocks"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorData } = await import("@/lib/rpc/client")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	guardState.refuse = false
	guardState.roles = undefined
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
})

afterAll(() => {
	mock.restore()
})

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
