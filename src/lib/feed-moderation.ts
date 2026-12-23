import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { PostStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { bumpPostCount, commentUnhideFields, postUnhideFields } from "@/lib/feed-shared"
import { lockKey } from "@/lib/locks"
import db, { type DbOrTx } from "@/lib/prisma8"
import { sanitize } from "@/lib/sanitize"
import { recomputeStreak } from "@/lib/streak"
import { formatDbTimestamp } from "@/lib/time"
import { isObjectReferenced } from "@/lib/uploads/in-use"
import { deleteObject } from "@/lib/uploads/r2"

/** Soft-delete your own reel. */
export async function deleteOwnPost(postId: string, userId: string): Promise<void> {
	const { unshared } = await db.transaction(async tx => {
		// The same lock creates take, so a create naming this key cannot land between the reference count below and the delete.
		await lockKey(tx, `post:${userId}`)
		const post = await tx.orm.public.Post.where({ deletedAt: null, id: postId, userId })
			.select("objectKey", "thumbnailKey")
			.first()
		if (!post) throw new HttpError("NOT_FOUND", "Post not found")
		await tx.orm.public.Post.where({ deletedAt: null, id: postId, userId }).updateFirst({
			deletedAt: formatDbTimestamp(new Date()),
			status: PostStatus.REMOVED,
		})
		// Deleting the only reel on a day removes that day from the run, so the streak is recomputed with it – same rule as deleting a devlog.
		await recomputeStreak(tx, userId)
		// A key another live post still points at is not ours to remove: the row was gone but the bytes were shared, and deleting them broke the other reel.
		const removable: string[] = []
		for (const key of new Set([post.objectKey, post.thumbnailKey])) {
			if (!key) continue
			const stillUsed = await tx.orm.public.Post.where({ deletedAt: null })
				.where(other => or(other.objectKey.eq(key), other.thumbnailKey.eq(key)))
				.select("id")
				.first()
			if (!stillUsed && !(await isObjectReferenced(tx, userId, key))) removable.push(key)
		}
		return { unshared: removable }
	})

	// The row is gone, so nothing may keep serving the file: a public bucket URL outlives the post. Best-effort – a storage hiccup must not fail the delete the person asked for.
	for (const key of unshared)
		await deleteObject(key).catch(err => console.error(`[feed] could not delete ${key} for ${postId}:`, err))
}

// ─── Moderation ──────────────────────────────────────────────────────────────

export async function hidePost(postId: string, moderatorId: string, reason: string): Promise<void> {
	const count = await db.orm.public.Post.where({ deletedAt: null, id: postId }).updateAndCount({
		// A staff decision replaces an automatic one, so the report threshold no longer explains the hide.
		autoHiddenAt: null,
		autoHideReportCount: null,
		hiddenAt: formatDbTimestamp(new Date()),
		// A moderator's own hide supersedes the ban's stamp, so lifting the ban cannot undo this separate decision.
		hiddenByBanAt: null,
		hiddenById: moderatorId,
		hiddenReason: sanitize(reason),
		status: PostStatus.HIDDEN,
	})
	if (count === 0) throw new HttpError("NOT_FOUND", "Post not found")
}

/**
 * Hide a reel after enough people reported it.
 *
 * The caller owns the transaction and the advisory lock, so the open-report count it acted on cannot move between reading it and this write. `hiddenById` stays null: no person made this decision, and the audit row records the threshold instead. A run that returns false means someone else already hid or deleted the reel, so staff keep the reason they gave rather than it being overwritten by the count.
 */
export async function autoHidePost(tx: DbOrTx, postId: string, reportCount: number): Promise<boolean> {
	const now = formatDbTimestamp(new Date())
	const count = await tx.orm.public.Post.where({ deletedAt: null, id: postId })
		.where(post => post.hiddenAt.isNull())
		.updateAndCount({
			autoHiddenAt: now,
			autoHideReportCount: reportCount,
			hiddenAt: now,
			hiddenById: null,
			hiddenReason: `Automatically hidden after ${reportCount} ${reportCount === 1 ? "report" : "reports"}`,
			status: PostStatus.HIDDEN,
		})
	return count > 0
}

const AUTHOR_BANNED_MESSAGE = "Its author is banned. Lift the ban before restoring this."

export async function restorePost(postId: string): Promise<void> {
	// A reel a ban hid comes back through the unban, not here: restoring it now would republish a banned member's reel.
	const count = await db.orm.public.Post.where({
		deletedAt: null,
		id: postId,
		status: PostStatus.HIDDEN,
	})
		.where(post => post.hiddenByBanAt.isNull())
		.where(post => post.user.some(author => author.bannedAt.isNull()))
		.updateAndCount(postUnhideFields)
	if (count > 0) return
	const banned = await db.orm.public.Post.where({ deletedAt: null, id: postId, status: PostStatus.HIDDEN })
		.where(post => post.user.some(author => author.bannedAt.isNotNull()))
		.select("id")
		.first()
	if (banned) throw new HttpError("CONFLICT", AUTHOR_BANNED_MESSAGE)
	throw new HttpError("NOT_FOUND", "Post not found")
}

export async function hideComment(commentId: string, moderatorId: string, reason: string): Promise<void> {
	await db.transaction(async tx => {
		const count = await tx.orm.public.PostComment.where({ deletedAt: null, id: commentId })
			.where(target => target.hiddenAt.isNull())
			.updateAndCount({
				autoHiddenAt: null,
				autoHideReportCount: null,
				hiddenAt: formatDbTimestamp(new Date()),
				hiddenByBanAt: null,
				hiddenById: moderatorId,
				hiddenReason: sanitize(reason),
			})
		if (count === 0) throw new HttpError("NOT_FOUND", "Comment not found")
		const comment = await tx.orm.public.PostComment.whereUnique({ id: commentId }).select("postId").firstOrThrow()
		// A hidden comment is out of the feed, so it is out of the count too.
		await bumpPostCount(tx, comment.postId, "commentCount", -count)
	})
}

/** The comment counterpart of `autoHidePost`: the caller holds the lock, and the parent's count comes down with the hide. */
export async function autoHideComment(tx: DbOrTx, commentId: string, reportCount: number): Promise<boolean> {
	const now = formatDbTimestamp(new Date())
	const count = await tx.orm.public.PostComment.where({ deletedAt: null, id: commentId })
		.where(entry => entry.hiddenAt.isNull())
		.updateAndCount({
			autoHiddenAt: now,
			autoHideReportCount: reportCount,
			hiddenAt: now,
			hiddenById: null,
			hiddenReason: `Automatically hidden after ${reportCount} ${reportCount === 1 ? "report" : "reports"}`,
		})
	if (count === 0) return false
	const commentRow = await tx.orm.public.PostComment.whereUnique({ id: commentId }).select("postId").firstOrThrow()
	await bumpPostCount(tx, commentRow.postId, "commentCount", -count)
	return true
}

/** Put a hidden comment back. The mirror of `hideComment`, count included: a comment in the feed is a comment in the count. */
export async function restoreComment(commentId: string): Promise<void> {
	await db.transaction(async tx => {
		// Only a comment a moderator hid: one a ban hid comes back through the unban, which is the only path that can undo that hide.
		const count = await tx.orm.public.PostComment.where({ deletedAt: null, id: commentId })
			.where(target => target.hiddenAt.isNotNull())
			.where(target => target.hiddenByBanAt.isNull())
			.where(target => target.user.some(author => author.bannedAt.isNull()))
			.updateAndCount(commentUnhideFields)
		if (count === 0) {
			const banned = await tx.orm.public.PostComment.where({ deletedAt: null, id: commentId })
				.where(target => target.hiddenAt.isNotNull())
				.where(target => target.user.some(author => author.bannedAt.isNotNull()))
				.select("id")
				.first()
			if (banned) throw new HttpError("CONFLICT", AUTHOR_BANNED_MESSAGE)
			throw new HttpError("NOT_FOUND", "Comment not found")
		}
		const comment = await tx.orm.public.PostComment.whereUnique({ id: commentId }).select("postId").firstOrThrow()
		await bumpPostCount(tx, comment.postId, "commentCount", count)
	})
}
