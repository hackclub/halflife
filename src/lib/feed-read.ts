import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { avatarUrl } from "@/lib/avatar"
import { displayName } from "@/lib/display-name"
import { Role } from "@/lib/enums"
import type { FeedItem, FeedPage } from "@/lib/feed-schema"
import { visible } from "@/lib/feed-shared"
import { decodeCursor, pageResult } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { effectiveDateFor, getProgramSettings, isTimeZone, startOfDay } from "@/lib/program"
import { streakAsOf } from "@/lib/streak"
import { formatDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/** One feed row as Prisma 8 reads it, with the author and project attached. Timestamps are PostgreSQL text until `toFeedItem` parses them. */
export interface PostWithAuthor {
	caption: string
	commentCount: number
	durationSeconds: number | null
	height: number | null
	id: string
	kind: Models.public_Post["kind"]
	likeCount: number
	objectKey: string
	pinnedAt: string | null
	publishedAt: string | null
	themeProject: { deletedAt: string | null; id: string; theme: string; title: string } | null
	thumbnailKey: string | null
	user: {
		currentStreak: number
		displayName: string | null
		id: string
		image: string | null
		lastStreakDate: string | null
		name: string | null
		slackId: string | null
	}
	viewCount: number
	width: number | null
}

export function toFeedItem(post: PostWithAuthor, likedPostIds: ReadonlySet<string>, today: string): FeedItem {
	return {
		author: {
			id: post.user.id,
			image: avatarUrl(post.user),
			name: displayName(post.user),
			// The column is only correct as of the last devlog or reel; `streakAsOf` expires a run that has gone quiet.
			streak: streakAsOf(post.user, today),
		},
		caption: post.caption,
		commentCount: post.commentCount,
		durationSeconds: post.durationSeconds,
		height: post.height,
		id: post.id,
		kind: post.kind,
		likeCount: post.likeCount,
		likedByMe: likedPostIds.has(post.id),
		pinned: post.pinnedAt !== null,
		// A reel outlives a deleted project, but stops pointing at it.
		project:
			post.themeProject && !post.themeProject.deletedAt
				? {
						id: post.themeProject.id,
						theme: post.themeProject.theme,
						title: post.themeProject.title,
					}
				: null,
		publishedAt: parseNullableTimestamp(post.publishedAt),
		thumbnailUrl: publicUrlFor(post.thumbnailKey),
		// Keys are stored, never URLs, so the bucket or CDN can move without rewriting a single row. The URL is minted here, at read time.
		videoUrl: publicUrlFor(post.objectKey),
		viewCount: post.viewCount,
		width: post.width,
	}
}

/** The author is required by the foreign key, so a missing one is a data-integrity error rather than a row to render without one. */
export function withAuthor(
	row: Omit<PostWithAuthor, "user"> & { user: PostWithAuthor["user"] | null },
): PostWithAuthor {
	if (!row.user) throw new Error(`post ${row.id} has no author`)
	return { ...row, user: row.user }
}

/** The feed's order: newest first by the moment a reel went up, with the id as the tiebreaker. Cursor pages carry both halves of that position, so a page boundary that falls between two reels posted in the same millisecond drops neither. */
export function feedOrdered() {
	return db.orm.public.Post.where(visible())
		.select(
			"caption",
			"commentCount",
			"durationSeconds",
			"height",
			"id",
			"kind",
			"likeCount",
			"objectKey",
			"pinnedAt",
			"publishedAt",
			"thumbnailKey",
			"viewCount",
			"width",
		)
		.include("themeProject", project => project.select("deletedAt", "id", "theme", "title"))
		.include("user", user =>
			// The Slack id is read, never rendered: it is how `avatarUrl` reaches Cachet for a face, and the mapper drops the rest of the row before anything leaves the server.
			user.select("currentStreak", "displayName", "id", "image", "lastStreakDate", "name", "slackId"),
		)
		.orderBy([post => post.publishedAt.desc(), post => post.id.desc()])
}

/**
 * One page of the feed, newest first, announcements included.
 *
 * An admin's reel from today leads it, so it is the first thing everyone sees that day, whether it was posted as an announcement or as an ordinary reel. From the next day it is back in its place by date, like any other. "Today" is the viewer's own day, from the timezone their browser sends: one posted late at night in New York is still today's for someone waking up in Delhi. A missing or unknown zone falls back to the program's.
 *
 * The leading reels are returned as their own list rather than spliced into the paged rows. Paginating a cursor across two different orderings is how a feed starts skipping or repeating items – the set is small, bounded, and only needed on the first page.
 */
export async function getFeed(
	viewerId: string,
	opts: { cursor?: string; limit: number; timeZone?: string },
): Promise<FeedPage> {
	const position = opts.cursor === undefined ? null : decodeCursor(opts.cursor)
	// The rows after the cursor position, by filter rather than Prisma's row cursor: `publishedAt` is nullable
	// (legacy reels have none, and they sort first in a descending list), and a position at a null `publishedAt`
	// used to fall back to the first page, so the feed looped on page 1 forever and never reached the dated
	// reels behind the nulls. After a null position come the rest of the nulls (by id) and then every dated
	// reel; after a dated one, the older dated reels.
	const ordered = feedOrdered()
	const at = position?.at ?? null
	const positioned = position
		? at === null
			? ordered.where(post => or(and(post.publishedAt.isNull(), post.id.lt(position.id)), post.publishedAt.isNotNull()))
			: ordered.where(post =>
					or(
						post.publishedAt.lt(formatDbTimestamp(at)),
						and(post.publishedAt.eq(formatDbTimestamp(at)), post.id.lt(position.id)),
					),
				)
		: ordered
	const fetched = await positioned.limit(opts.limit + 1).all()
	const rows = fetched.map(withAuthor)
	// The program day whose streak every author's cached run is read against; the same expiry every other surface uses.
	const settings = await getProgramSettings()
	const today = effectiveDateFor(new Date(), settings.programTimezone)

	let leading: PostWithAuthor[] = []
	if (!opts.cursor) {
		const timeZone = opts.timeZone && isTimeZone(opts.timeZone) ? opts.timeZone : settings.programTimezone
		leading = (
			await feedOrdered()
				.where(post => post.publishedAt.gte(formatDbTimestamp(startOfDay(new Date(), timeZone))))
				.where(post => post.user.some(author => author.roles.some(userRole => userRole.role.eq(Role.ADMIN))))
				.limit(5)
				.all()
		).map(withAuthor)
	}

	// Each reel once: the leading ones are taken out of the page below them. A later page can still carry one, which the client drops as already seen.
	// The cursor is read off the page before that filtering: it names a position in the whole feed, so a
	// page of nothing but leading reels still advances instead of looping on the same cursor.
	const leadIds = new Set(leading.map(p => p.id))
	const page = pageResult(rows, opts.limit, {
		at: row => parseNullableTimestamp(row.publishedAt),
		column: "publishedAt",
		direction: "desc",
	})
	const pageItems = page.items.filter(p => !leadIds.has(p.id))
	const all = [...leading, ...pageItems]

	// One query for the viewer's likes across the whole page, rather than a correlated exists() per row.
	const liked =
		all.length > 0
			? await db.orm.public.PostLike.where(like => like.postId.in(all.map(p => p.id)))
					.where({ userId: viewerId })
					.select("postId")
					.all()
			: []
	const likedIds = new Set(liked.map(l => l.postId))

	return {
		items: pageItems.map(p => toFeedItem(p, likedIds, today)),
		leading: leading.map(p => toFeedItem(p, likedIds, today)),
		nextCursor: page.nextCursor,
	}
}

/**
 * One maker's own published reels, newest first, for their profile.
 *
 * The same `visible` filter and the same mapper as the feed, on purpose: a reel a moderator hid, or the author deleted, is not on their profile either, and whether the viewer has liked it is answered the way the feed answers it.
 */
export async function getCreatorReels(creatorId: string, viewerId: string, limit = 24): Promise<FeedItem[]> {
	const rows = (await feedOrdered().where({ userId: creatorId }).limit(limit).all()).map(withAuthor)
	if (rows.length === 0) return []

	// One query for the viewer's likes across the whole set, exactly as the feed.
	const liked = await db.orm.public.PostLike.where(like => like.postId.in(rows.map(p => p.id)))
		.where({ userId: viewerId })
		.select("postId")
		.all()
	const likedIds = new Set(liked.map(l => l.postId))
	const { programTimezone } = await getProgramSettings()
	const today = effectiveDateFor(new Date(), programTimezone)
	return rows.map(p => toFeedItem(p, likedIds, today))
}
