import { z } from "zod"
import { rateLimitedInMemory } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import {
	addComment,
	createPost,
	deleteOwnComment,
	deleteOwnPost,
	type FeedItem,
	getComments,
	getFeed,
	recordView,
	setLike,
} from "@/lib/feed"
import { paginationQuery } from "@/lib/pagination"
import { hasPermission, Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { PLATFORM_INFO, readPublicReelLink } from "@/lib/public-reels"
import { assertNoOwedReel, reelLockReason } from "@/lib/reel-gate"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"
import { commentSchema, createPostSchema, likeSchema, publicReelLinksSchema } from "@/lib/schemas/feed"
import { parseDbTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * The Doomscroller and everything hanging off a reel: the feed page, posting, liking, viewing, comments, and the public links a reel collects.
 *
 * The guard split from the REST routes is preserved exactly, including the parts that look inconsistent: listing the feed, reading comments and listing your own submission reels are read procedures a suspended maker may still call, while creating, deleting, liking, commenting, counting a view and adding public links are write procedures. Do not "fix" the view counter into a read – a suspended account's views do not count.
 *
 * Dates leave as ISO strings in the handlers below, as they did over JSON (`FeedItem.publishedAt` and `CommentView.createdAt` are `Date`s in the library). The clients keep their Zod parses over these results, so a shape drift on either side still fails loudly rather than rendering garbage.
 *
 * One deliberate loss against the REST create-post route: a body that fails schema validation no longer writes a `USER_CREATE_POST_FAILED` audit row. Input validation now happens before the handler exists, and there is no checkpoint key to record on a body that did not parse – but every refusal the handler itself reaches (owed reel, upload ownership, announcement permission) is still recorded, which is where makers actually get stuck.
 */

const postIdInput = z.object({ id: cuid }).strict()

/** A feed row with its date on the wire, as the client's `FeedPageSchema` has always read it. */
function wireFeedItem(item: FeedItem): Omit<FeedItem, "publishedAt"> & { publishedAt: string | null } {
	return { ...item, publishedAt: item.publishedAt?.toISOString() ?? null }
}

/** A comment with its date on the wire, as `ReelComments`' schema has always read it. */
function wireComment(comment: Awaited<ReturnType<typeof addComment>>) {
	return { ...comment, createdAt: comment.createdAt.toISOString() }
}

/**
 * Record a refused post.
 *
 * Deliberately not carrying the caption: the reason is the diagnostic, and a maker's own words are not needed to find it. The checkpoint key comes from the validated input.
 */
async function logPostRefusal(
	userId: string,
	actorEmail: string,
	checkpointKey: string | null,
	err: unknown,
): Promise<void> {
	const code = err instanceof HttpError ? err.code : "INTERNAL"
	await logAudit({
		action: AuditAction.USER_CREATE_POST_FAILED,
		actorEmail,
		actorId: userId,
		metadata: {
			code,
			reason: err instanceof Error ? err.message : String(err),
			...(checkpointKey ? { checkpointKey } : {}),
		},
		targetId: userId,
		targetType: "User",
	})
}

const SUBMISSION_KEY = /^(w([1-9]|10)-reel-submission|wu-[A-Za-z0-9_]{1,64}-reel-submission)$/

export const feedRouter = {
	/**
	 * Record where a Half Life reel was also posted publicly – one Public Reels row per link – so a post that goes viral can be found and paid for.
	 *
	 * Only the reel's author can add links to it. Each link is checked against its platform and stored in its tidy form (lib/public-reels.ts), which is also what makes a post claimable once: the same link sent again by its owner is accepted and not duplicated, and a link someone else already added is refused. Nothing is written unless every link passes, so a typo in one field never leaves the others half saved.
	 */
	addPublicLinks: writeProcedure
		.input(publicReelLinksSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const post = await db.orm.public.Post.where({ deletedAt: null, id: input.id, userId: context.gate.user.id })
				.select("id", "themeProjectId")
				.first()
			if (!post) throw new HttpError("NOT_FOUND", "Reel not found")

			const links: { platform: keyof typeof PLATFORM_INFO; url: string }[] = []
			const errors: { [_: string]: string } = {}
			for (const link of input.links) {
				const read = readPublicReelLink(link.platform, link.url)
				if ("error" in read) errors[link.platform] = read.error
				else links.push({ platform: link.platform, url: read.url })
			}

			const taken = await db.orm.public.PublicReel.where(reel => reel.url.in(links.map(l => l.url)))
				.select("url", "postId", "userId")
				.all()
			const attached = new Set<string>()
			for (const row of taken) {
				const link = links.find(l => l.url === row.url)
				if (!link) continue
				if (row.userId !== context.gate.user.id) {
					errors[link.platform] =
						`That ${PLATFORM_INFO[link.platform].label} post has already been added by someone else.`
					continue
				}
				if (row.postId === post.id) attached.add(row.url)
				else
					errors[link.platform] =
						`That ${PLATFORM_INFO[link.platform].label} post is already attached to another of your reels.`
			}
			if (Object.keys(errors).length > 0)
				throw new HttpError("VALIDATION_FAILED", Object.values(errors)[0] ?? "Check your links", {
					fields: errors,
				})

			// Only a link already on this reel is saved in advance. Anything else is new, and the unique url still settles a race.
			const fresh = links.filter(l => !attached.has(l.url))
			if (fresh.length > 0)
				await db.orm.public.PublicReel.createAll(
					fresh.map(l => ({
						email: context.gate.user.email,
						platform: l.platform,
						postId: post.id,
						themeProjectId: post.themeProjectId,
						url: l.url,
						userId: context.gate.user.id,
					})),
					// Two tabs sending the same link at once: the unique url settles it.
					{ onConflict: "skip" },
				)

			return { saved: links.length }
		}),

	/** Add a comment to a reel. */
	createComment: writeProcedure.input(commentSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		// Spam brake: ten comments a minute per account. In-memory per instance like every other app rate limit (see lib/rate-limit), so it stops one account flooding the feed, not a distributed attack.
		if (rateLimitedInMemory(`comment:${context.gate.user.id}`))
			throw new HttpError("RATE_LIMITED", "Slow down. Try again in a moment")

		const comment = await addComment(input.id, context.gate.user.id, input.body)

		await logAudit({
			action: AuditAction.USER_COMMENT_POST,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { postId: input.id },
			targetId: comment.id,
			targetType: "PostComment",
		})

		// The post's count as the server now holds it: the client patches from this rather than incrementing its
		// own copy, which two mounted comment panels (or a slow first response) would lose-update.
		const post = await db.orm.public.Post.whereUnique({ id: input.id }).select("commentCount").first()
		return { comment: wireComment(comment), commentCount: post?.commentCount ?? 0 }
	}),

	/**
	 * Post a reel.
	 *
	 * A refusal is recorded before it is returned: a maker blocked by an owed reel, or by an upload-ownership check, should leave a row, because this is the only place the number of people stuck that way can be seen.
	 */
	createPost: writeProcedure.input(createPostSchema).handler(async ({ context, input }) => {
		try {
			// A checkpoint reel is checkpoint work, so a deleted reel that is still owed holds it – unless this is that reel coming back. Freeform posts are not a checkpoint and are never held.
			if (input.checkpointKey) await assertNoOwedReel(context.gate.user.id, input.checkpointKey)

			const post = await createPost({
				byteSize: input.byteSize ?? null,
				canManageFeed: hasPermission(context.gate.roles, Permission.MANAGE_FEED),
				caption: input.caption,
				checkpointKey: input.checkpointKey ?? null,
				contentType: input.contentType ?? null,
				durationSeconds: input.durationSeconds ?? null,
				height: input.height ?? null,
				kind: input.kind,
				objectKey: input.objectKey,
				themeProjectId: input.themeProjectId ?? null,
				thumbnailKey: input.thumbnailKey ?? null,
				userId: context.gate.user.id,
				width: input.width ?? null,
			})

			await logAudit({
				action: AuditAction.USER_CREATE_POST,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: { kind: post.kind, themeProjectId: post.project?.id ?? null },
				targetId: post.id,
				targetType: "Post",
			})

			return { post: wireFeedItem(post) }
		} catch (err) {
			await logPostRefusal(context.gate.user.id, context.gate.user.email, input.checkpointKey ?? null, err)
			throw err
		}
	}),

	/** Delete one of your own comments. */
	deleteComment: writeProcedure.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		const commentCount = await deleteOwnComment(input.id, context.gate.user.id)

		await logAudit({
			action: AuditAction.USER_DELETE_COMMENT,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			targetId: input.id,
			targetType: "PostComment",
		})

		return { commentCount, deleted: true }
	}),

	/**
	 * Delete one of your own posts.
	 *
	 * A reel on a checkpoint can only go while its week can still take work: a week in review or decided keeps its reels as its record, and a passed week could never have the reel re-recorded, which would hold the rest of the map forever (see lib/reel-gate).
	 */
	deletePost: writeProcedure.input(postIdInput).handler(async ({ context, input }) => {
		const post = await db.orm.public.Post.where({ deletedAt: null, id: input.id, userId: context.gate.user.id })
			.select("checkpointKey", "themeProjectId")
			.first()
		if (!post) throw new HttpError("NOT_FOUND", "Post not found")
		if (post.checkpointKey) {
			const locked = await reelLockReason(context.gate.user.id, post.themeProjectId, post.checkpointKey)
			if (locked) throw new HttpError("PHASE_LOCKED", locked)
		}

		await deleteOwnPost(input.id, context.gate.user.id)

		await logAudit({
			action: AuditAction.USER_DELETE_POST,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { checkpointKey: post.checkpointKey },
			targetId: input.id,
			targetType: "Post",
		})

		return { deleted: true }
	}),

	/** One page of the Doomscroller, today's admin reels first. */
	list: sessionProcedure
		.input(paginationQuery.extend({ tz: z.string().max(64).optional() }))
		.handler(async ({ context, input }) => {
			const page = await getFeed(context.gate.user.id, {
				cursor: input.cursor,
				limit: input.limit,
				timeZone: input.tz,
			})
			return {
				items: page.items.map(wireFeedItem),
				leading: page.leading.map(wireFeedItem),
				nextCursor: page.nextCursor,
			}
		}),

	/** A reel's comments, newest first, one page back through the cursor. */
	listComments: sessionProcedure.input(paginationQuery.extend({ id: cuid })).handler(async ({ context, input }) => {
		const page = await getComments(input.id, context.gate.user.id, {
			cursor: input.cursor,
			limit: input.limit,
		})
		return { items: page.items.map(wireComment), nextCursor: page.nextCursor }
	}),

	/**
	 * The closing reels a maker has already posted for one hand-in, newest first.
	 *
	 * A returned week is handed in again, and the reel that closed it is still up: this is what lets the maker pick it back instead of filming the same walkthrough twice. Scoped to a single submission checkpoint rather than to every reel they own, so a week cannot be handed in on another week's video.
	 */
	listMySubmissionReels: sessionProcedure
		.input(z.object({ checkpointKey: z.string().regex(SUBMISSION_KEY, "Not a submission checkpoint") }).strict())
		.handler(async ({ context, input }) => {
			const reels = await db.orm.public.Post.where({
				checkpointKey: input.checkpointKey,
				deletedAt: null,
				userId: context.gate.user.id,
			})
				.orderBy(post => post.createdAt.desc())
				.select("caption", "createdAt", "durationSeconds", "id", "objectKey", "thumbnailKey")
				.all()

			return {
				reels: reels.map(reel => ({
					caption: reel.caption,
					createdAt: parseDbTimestamp(reel.createdAt).toISOString(),
					durationSeconds: reel.durationSeconds,
					id: reel.id,
					objectKey: reel.objectKey,
					thumbnailUrl: publicUrlFor(reel.thumbnailKey),
					videoUrl: publicUrlFor(reel.objectKey),
				})),
			}
		}),

	/** Count a view. Deliberately not audit-logged: this fires once per viewer per reel and would bury every other action in the log. */
	recordView: writeProcedure.input(postIdInput).handler(async ({ context, input }) => ({
		viewCount: await recordView(input.id, context.gate.user.id),
	})),

	/** Take back a public link you added. Only your own; removing it also frees the link to be added again. */
	removePublicLink: writeProcedure.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		const count = await db.orm.public.PublicReel.where({ id: input.id, userId: context.gate.user.id }).deleteAndCount()
		if (count === 0) throw new HttpError("NOT_FOUND", "Link not found")
		return { deleted: true }
	}),

	/** Set the like state explicitly – idempotent, unlike a toggle. */
	setLike: writeProcedure
		.input(likeSchema.extend({ id: cuid }))
		.handler(({ context, input }) => setLike(input.id, context.gate.user.id, input.liked)),
}
