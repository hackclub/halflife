import "server-only"
import { markReel } from "@/lib/analytics"
import { PostKind, PostStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { feedOrdered, toFeedItem, withAuthor } from "@/lib/feed-read"
import type { FeedItem } from "@/lib/feed-schema"
import { bumpPostCount, visible } from "@/lib/feed-shared"
import { lockKey } from "@/lib/locks"
import db from "@/lib/prisma8"
import { currentWeekNumber, effectiveDateFor, getProgramSettings } from "@/lib/program"
import { sanitize } from "@/lib/sanitize"
import { recomputeStreak } from "@/lib/streak"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { requireConfirmedUpload } from "@/lib/uploads/confirmed"
import { isOwnedKey } from "@/lib/uploads/r2"

/** Where reel uploads live in the bucket. Keys are validated against this. */
export const POST_UPLOAD_FOLDER = "posts"

export interface CreatePostInput {
	byteSize?: number | null
	/** True when the author holds MANAGE_FEED. Only they may announce. */
	canManageFeed: boolean
	caption: string
	/** The trail node this reel answers, e.g. "w3-reel-2". Null off the trail. */
	checkpointKey?: string | null
	contentType?: string | null
	durationSeconds?: number | null
	height?: number | null
	kind: PostKind
	objectKey: string
	themeProjectId?: string | null
	thumbnailKey?: string | null
	userId: string
	width?: number | null
}

/**
 * An object key must live under this user's own prefix.
 *
 * `/api/upload/presign` builds keys as `posts/<userId>/<uuid>.<ext>`, but the key travels through the browser between the upload and this call, so the server has to check it rather than trust it. Without this, a post can be created pointing at somebody else's object – or at a key outside the posts folder entirely.
 */
function assertOwnedKey(userId: string, key: string, field: string): void {
	// Ownership plus the folder: a reel's video has to be in the posts folder, so a key that is genuinely yours but was uploaded as session evidence cannot be re-filed as a reel.
	if (!isOwnedKey(userId, key) || !key.startsWith(`${POST_UPLOAD_FOLDER}/`))
		throw new HttpError("VALIDATION_FAILED", `That ${field} is not one of your uploads`)
}

export async function createPost(input: CreatePostInput): Promise<FeedItem> {
	if (input.kind === PostKind.ANNOUNCEMENT && !input.canManageFeed)
		throw new HttpError("FORBIDDEN", "Only the Half Life team can post announcements")

	assertOwnedKey(input.userId, input.objectKey, "video")
	if (input.thumbnailKey) assertOwnedKey(input.userId, input.thumbnailKey, "thumbnail")

	// The key travelled back through the browser, so it is only a name until the confirmation record says the bytes
	// landed and passed their checks. The post takes its size and type from that record, never from the request.
	const video = await requireConfirmedUpload(input.userId, input.objectKey, [POST_UPLOAD_FOLDER])
	if (input.thumbnailKey) await requireConfirmedUpload(input.userId, input.thumbnailKey, [POST_UPLOAD_FOLDER])

	if (input.themeProjectId) {
		// A reel can be attached to a project, but only to one of yours – otherwise a reel could be filed against someone else's submission.
		const owned = await db.orm.public.ThemeProject.where({
			deletedAt: null,
			id: input.themeProjectId,
			userId: input.userId,
		})
			.select("id")
			.first()
		if (!owned) throw new HttpError("NOT_FOUND", "Project not found")
	}

	const caption = sanitize(input.caption)
	const weekNumber = await currentWeekNumber()

	// The reel and the streak day it earns land together: a rolled-back post must not leave a day behind, exactly as a rolled-back devlog must not.
	const created = await db.transaction(async tx => {
		// One key, one live post. Two posts pointing at the same object used to be possible (post the same key again), and deleting either then removed the bytes the other still shows. The lock serialises creates and deletes for this person, since there is no unique index on the column yet.
		await lockKey(tx, `post:${input.userId}`)
		const duplicate = await tx.orm.public.Post.where({ deletedAt: null, objectKey: input.objectKey })
			.select("id")
			.first()
		if (duplicate) throw new HttpError("CONFLICT", "That video is already posted")

		const now = formatDbTimestamp(new Date())
		const post = await tx.orm.public.Post.create({
			byteSize: video.byteSize,
			caption,
			checkpointKey: input.checkpointKey ?? null,
			contentType: video.contentType,
			durationSeconds: input.durationSeconds ?? null,
			height: input.height ?? null,
			kind: input.kind,
			objectKey: input.objectKey,
			publishedAt: now,
			// There is no transcoding step yet: the file is already in R2 by the time this runs, so the post is playable immediately. PROCESSING stays in the enum for when a pipeline lands and the thumbnail arrives later.
			status: PostStatus.PUBLISHED,
			themeProjectId: input.themeProjectId ?? null,
			thumbnailKey: input.thumbnailKey ?? null,
			userId: input.userId,
			weekNumber,
			width: input.width ?? null,
			...(input.kind === PostKind.ANNOUNCEMENT ? { pinnedAt: now } : {}),
		})

		// A participant's own reel, not a staff announcement.
		if (input.kind !== PostKind.ANNOUNCEMENT) await recomputeStreak(tx, input.userId)

		return post
	})

	if (input.kind !== PostKind.ANNOUNCEMENT) await markReel(input.userId, parseDbTimestamp(created.createdAt))

	const [row] = await feedOrdered().where({ id: created.id }).limit(1).all()
	if (!row) throw new HttpError("NOT_FOUND", "Post not found")
	const { programTimezone } = await getProgramSettings()
	return toFeedItem(withAuthor(row), new Set(), effectiveDateFor(new Date(), programTimezone))
}

/**
 * Record that someone watched a reel.
 *
 * The unique key does the work: a repeat view is a failed insert, so the count only moves when a genuinely new viewer arrives. This matters because the program pays prizes on virality – a number anyone can inflate by refreshing is a number that decides who gets a drawing tablet.
 */
export function recordView(postId: string, userId: string): Promise<number> {
	return db.transaction(async tx => {
		// Only a live, published reel counts. Without this, views keep accruing on a hidden or deleted post, and the virality number those prizes rest on could be moved for a reel that is out of the feed.
		const post = await tx.orm.public.Post.where({ id: postId, ...visible() })
			.select("id")
			.first()
		if (!post) throw new HttpError("NOT_FOUND", "Post not found")

		const inserted = await tx.orm.public.PostView.createAll([{ postId, userId }], { onConflict: "skip" })
		if (inserted.length === 0) {
			const existing = await tx.orm.public.Post.whereUnique({ id: postId }).select("viewCount").first()
			return existing?.viewCount ?? 0
		}
		return bumpPostCount(tx, postId, "viewCount", inserted.length)
	})
}

/**
 * Like or unlike. Explicitly stated rather than toggled: a toggle sent twice by an impatient double-tap ends in whichever state the race landed on, and the client always knows which one it means.
 */
export function setLike(
	postId: string,
	userId: string,
	liked: boolean,
): Promise<{ likeCount: number; likedByMe: boolean }> {
	return db.transaction(async tx => {
		const post = await tx.orm.public.Post.where({ id: postId, ...visible() })
			.select("id")
			.first()
		if (!post) throw new HttpError("NOT_FOUND", "Post not found")

		const delta = liked
			? (await tx.orm.public.PostLike.createAll([{ postId, userId }], { onConflict: "skip" })).length
			: -(await tx.orm.public.PostLike.where({ postId, userId }).deleteAndCount())

		if (delta === 0) {
			const current = await tx.orm.public.Post.whereUnique({ id: postId }).select("likeCount").firstOrThrow()
			return { likeCount: current.likeCount, likedByMe: liked }
		}

		return { likeCount: await bumpPostCount(tx, postId, "likeCount", delta), likedByMe: liked }
	})
}
