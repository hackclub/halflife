import "server-only"
import { PostStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import type { DbOrTx } from "@/lib/prisma8"

/**
 * Only PUBLISHED posts, and never a soft-deleted one.
 *
 * Defined once and reused by every read path. A feed filter that has to be rewritten at each call site is a filter that will eventually be written wrong at one of them, and the failure mode is a hidden post reappearing.
 */
export const visible = () => ({ deletedAt: null, status: PostStatus.PUBLISHED }) as const

/**
 * Clearing a moderation hide: every stamp the hide wrote, back to null, and the post back to published.
 *
 * Written once because the list is the safety-critical part – a stamp left set here is a post that stays
 * hidden (or worse, stays auto-hide-armed) after a moderator restored it. The comment form has no status
 * to restore. Both restore paths (a moderator undoing one hide, an unban undoing a ban's hides) clear
 * exactly these fields.
 */
export const postUnhideFields = {
	autoHiddenAt: null,
	autoHideReportCount: null,
	hiddenAt: null,
	hiddenByBanAt: null,
	hiddenById: null,
	hiddenReason: null,
	status: PostStatus.PUBLISHED,
} as const

export const commentUnhideFields = {
	autoHiddenAt: null,
	autoHideReportCount: null,
	hiddenAt: null,
	hiddenByBanAt: null,
	hiddenById: null,
	hiddenReason: null,
} as const

/** Atomically add `delta` to a post counter, returning the new value. Prisma 8 has no `increment`, so this is one raw statement rather than read-modify-write. The column is fixed per branch because a column name cannot be interpolated. */
export async function bumpPostCount(
	tx: DbOrTx,
	postId: string,
	column: "viewCount" | "likeCount" | "commentCount",
	delta: number,
): Promise<number> {
	if (column === "viewCount") {
		const plan = tx.raw
			.sql`UPDATE "post" SET "viewCount" = "viewCount" + ${delta} WHERE "id" = ${postId} RETURNING "viewCount" AS "viewCount"`
			.returnsRow({ viewCount: "pg/int4@1" })
			.build()
		const [row] = await tx.query(plan)
		if (!row) throw new HttpError("NOT_FOUND", "Post not found")
		return row.viewCount
	}
	if (column === "likeCount") {
		const plan = tx.raw
			.sql`UPDATE "post" SET "likeCount" = "likeCount" + ${delta} WHERE "id" = ${postId} RETURNING "likeCount" AS "likeCount"`
			.returnsRow({ likeCount: "pg/int4@1" })
			.build()
		const [row] = await tx.query(plan)
		if (!row) throw new HttpError("NOT_FOUND", "Post not found")
		return row.likeCount
	}
	const plan = tx.raw
		.sql`UPDATE "post" SET "commentCount" = "commentCount" + ${delta} WHERE "id" = ${postId} RETURNING "commentCount" AS "commentCount"`
		.returnsRow({ commentCount: "pg/int4@1" })
		.build()
	const [row] = await tx.query(plan)
	if (!row) throw new HttpError("NOT_FOUND", "Post not found")
	return row.commentCount
}
