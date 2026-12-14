import "server-only"
import { avatarUrl } from "@/lib/avatar"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import { bumpPostCount, visible } from "@/lib/feed-shared"
import { decodeCursor, pageResult } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { sanitize } from "@/lib/sanitize"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

export interface CommentView {
	author: { id: string; name: string | null; image: string | null }
	body: string
	createdAt: Date
	id: string
	mine: boolean
}

export async function getComments(
	postId: string,
	viewerId: string,
	opts: { cursor?: string; limit: number },
): Promise<{ items: CommentView[]; nextCursor: string | null }> {
	// A hidden or deleted post's comments are not readable by id. The filter on the comments themselves is not enough – the parent has to be visible too.
	const post = await db.orm.public.Post.where({ id: postId, ...visible() })
		.select("id")
		.first()
	if (!post) throw new HttpError("NOT_FOUND", "Post not found")

	// Newest first, like every other conversation on the platform. The thread reads top-down from what just happened, and "show older comments" walks the cursor further back rather than forward – so the order and the affordance name the same direction.
	const position = opts.cursor === undefined ? null : decodeCursor(opts.cursor)
	// Only the API reads this list, so a cursor that is not one of ours is a bad request rather than a page to fall back to.
	const filtered = db.orm.public.PostComment.where({ deletedAt: null, postId })
		.where(comment => comment.hiddenAt.isNull())
		.orderBy([comment => comment.createdAt.desc(), comment => comment.id.desc()])
	const rows = await (position?.at
		? filtered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
		: filtered
	)
		.limit(opts.limit + 1)
		.select("body", "createdAt", "id")
		// The Slack id is read for the avatar, exactly as the feed's author above.
		.include("user", user => user.select("displayName", "id", "image", "name", "slackId"))
		.all()
	const page = pageResult(rows, opts.limit, {
		at: row => parseDbTimestamp(row.createdAt),
		column: "createdAt",
		direction: "desc",
	})
	return {
		items: page.items.map(c => {
			if (!c.user) throw new Error(`comment ${c.id} has no author`)
			return {
				author: { id: c.user.id, image: avatarUrl(c.user), name: displayName(c.user) },
				body: c.body,
				createdAt: parseDbTimestamp(c.createdAt),
				id: c.id,
				mine: c.user.id === viewerId,
			}
		}),
		nextCursor: page.nextCursor,
	}
}

export function addComment(postId: string, userId: string, body: string): Promise<CommentView> {
	const clean = sanitize(body)
	if (!clean) throw new HttpError("VALIDATION_FAILED", "Say something")

	return db.transaction(async tx => {
		const post = await tx.orm.public.Post.where({ id: postId, ...visible() })
			.select("id")
			.first()
		if (!post) throw new HttpError("NOT_FOUND", "Post not found")

		const comment = await tx.orm.public.PostComment.create({ body: clean, postId, userId })
		await bumpPostCount(tx, postId, "commentCount", 1)

		const author = await tx.orm.public.User.whereUnique({ id: userId })
			.select("displayName", "id", "image", "name", "slackId")
			.firstOrThrow()
		return {
			author: { id: author.id, image: avatarUrl(author), name: displayName(author) },
			body: comment.body,
			createdAt: parseDbTimestamp(comment.createdAt),
			id: comment.id,
			mine: true,
		}
	})
}

/** Delete your own comment, returning the post's count after the decrement. Moderators use `hideComment` instead. */
export function deleteOwnComment(commentId: string, userId: string): Promise<number> {
	return db.transaction(async tx => {
		// `hiddenAt: null` too: a moderator-hidden comment already had its decrement when it was hidden, so letting the owner delete it as well would take the count down a second time and could drive it negative.
		const count = await tx.orm.public.PostComment.where({ deletedAt: null, id: commentId, userId })
			.where(target => target.hiddenAt.isNull())
			.updateAndCount({ deletedAt: formatDbTimestamp(new Date()) })
		if (count === 0) throw new HttpError("NOT_FOUND", "Comment not found")
		const comment = await tx.orm.public.PostComment.whereUnique({ id: commentId }).select("postId").firstOrThrow()
		return bumpPostCount(tx, comment.postId, "commentCount", -count)
	})
}
