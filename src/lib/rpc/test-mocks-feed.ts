import { mock } from "bun:test"
import type { HttpError } from "@/lib/errors"

/**
 * The feed/reels-slice mocks: the feed library, the reel gate, and public-reel link reading.
 *
 * Split from `test-mocks` to keep both files reviewable. Factories read state at call time, so the circular import with the core module is safe.
 */

export const feedState = {
	comment: {
		author: { id: "user-other", image: null, name: "Other" },
		body: "nice build",
		createdAt: new Date("2026-01-01T00:00:00.000Z"),
		id: "comment-1",
		mine: false,
	},
	createdPostInputs: [] as { [_: string]: unknown }[],
	moderationCalls: [] as { [_: string]: unknown }[],
	owedError: null as HttpError | null,
	rateLimited: false,
}

export const reelState = { lockReason: null as string | null }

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

/** Register the feed mocks. Called by `installRpcMocks`. */
export function installFeedMocks(): void {
	void mock.module("@/lib/feed", () => ({
		addComment: () => Promise.resolve(feedState.comment),
		createPost: (input: { [_: string]: unknown }) => {
			feedState.createdPostInputs.push(input)
			return Promise.resolve(feedPost)
		},
		deleteOwnComment: (id: string) => {
			feedState.moderationCalls.push({ fn: "deleteOwnComment", id })
			return Promise.resolve(0)
		},
		deleteOwnPost: () => Promise.resolve(),
		getComments: () => Promise.resolve({ items: [feedState.comment], nextCursor: null }),
		getFeed: () => Promise.resolve({ items: [feedPost], leading: [], nextCursor: null }),
		hideComment: (id: string, byId: string, reason: string) => {
			feedState.moderationCalls.push({ byId, fn: "hideComment", id, reason })
			return Promise.resolve()
		},
		hidePost: (id: string, byId: string, reason: string) => {
			feedState.moderationCalls.push({ byId, fn: "hidePost", id, reason })
			return Promise.resolve()
		},
		recordView: () => Promise.resolve(3),
		restoreComment: (id: string) => {
			feedState.moderationCalls.push({ fn: "restoreComment", id })
			return Promise.resolve()
		},
		restorePost: (id: string) => {
			feedState.moderationCalls.push({ fn: "restorePost", id })
			return Promise.resolve()
		},
		setLike: () => Promise.resolve({ likeCount: 7, likedByMe: true }),
	}))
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
}
