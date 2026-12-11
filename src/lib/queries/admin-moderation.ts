import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import type { ReportStatus, ReportTarget } from "@/lib/enums"
import { encodeCursor, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** Recent live reels, newest first, for the moderation panel. */
/** One row of the listRecentPostsForModeration list. */
export interface ModeratedPost {
	autoHiddenAt: Date | null
	autoHideReportCount: number | null
	caption: string
	createdAt: Date
	hiddenAt: Date | null
	hiddenReason: string | null
	id: string
	kind: Models.public_Post["kind"]
	publishedAt: Date | null
	themeProject: { id: string; title: string } | null
	user: { displayName: string | null; email: string; id: string; name: string | null }
}

export async function listRecentPostsForModeration(limit = 25): Promise<ModeratedPost[]> {
	const rows = await db.orm.public.Post.where({ deletedAt: null })
		.orderBy([post => post.publishedAt.desc(), post => post.id.desc()])
		.limit(limit)
		.select(
			"autoHiddenAt",
			"autoHideReportCount",
			"caption",
			"createdAt",
			"hiddenAt",
			"hiddenReason",
			"id",
			"kind",
			"publishedAt",
		)
		.include("themeProject", project => project.select("id", "title"))
		.include("user", user => user.select("displayName", "email", "id", "name"))
		.all()
	// An orphaned row is skipped and logged rather than failing the whole moderation list: the list is how staff would find the corruption, so it must still load.
	return rows.flatMap(post => {
		if (!post.user) {
			console.error(`[moderation] post ${post.id} has no author; skipped`)
			return []
		}
		return [
			{
				autoHiddenAt: parseNullableTimestamp(post.autoHiddenAt),
				autoHideReportCount: post.autoHideReportCount,
				caption: post.caption,
				createdAt: parseDbTimestamp(post.createdAt),
				hiddenAt: parseNullableTimestamp(post.hiddenAt),
				hiddenReason: post.hiddenReason,
				id: post.id,
				kind: post.kind,
				publishedAt: parseNullableTimestamp(post.publishedAt),
				themeProject: post.themeProject,
				user: post.user,
			},
		]
	})
}

/**
 * Recent live comments, newest first. A comment on a soft-deleted post is not shown – nobody can reach it to report it – but a hidden comment stays in the list so staff can see it was handled.
 */
/** One row of the listRecentCommentsForModeration list. */
export interface ModeratedComment {
	autoHiddenAt: Date | null
	autoHideReportCount: number | null
	body: string
	createdAt: Date
	hiddenAt: Date | null
	hiddenReason: string | null
	id: string
	post: { caption: string; id: string }
	user: { displayName: string | null; email: string; id: string; name: string | null }
}

export async function listRecentCommentsForModeration(limit = 25): Promise<ModeratedComment[]> {
	const rows = await db.orm.public.PostComment.where({ deletedAt: null })
		.where(comment => comment.post.some(post => post.deletedAt.isNull()))
		.orderBy([comment => comment.createdAt.desc(), comment => comment.id.desc()])
		.limit(limit)
		.select("autoHiddenAt", "autoHideReportCount", "body", "createdAt", "hiddenAt", "hiddenReason", "id")
		.include("post", post => post.select("caption", "id"))
		.include("user", user => user.select("displayName", "email", "id", "name"))
		.all()
	return rows.flatMap(comment => {
		if (!comment.post) {
			console.error(`[moderation] comment ${comment.id} has no post; skipped`)
			return []
		}
		if (!comment.user) {
			console.error(`[moderation] comment ${comment.id} has no author; skipped`)
			return []
		}
		return [
			{
				autoHiddenAt: parseNullableTimestamp(comment.autoHiddenAt),
				autoHideReportCount: comment.autoHideReportCount,
				body: comment.body,
				createdAt: parseDbTimestamp(comment.createdAt),
				hiddenAt: parseNullableTimestamp(comment.hiddenAt),
				hiddenReason: comment.hiddenReason,
				id: comment.id,
				post: comment.post,
				user: comment.user,
			},
		]
	})
}

/** Public reel links, newest first, so staff can find a post that went viral. */
/** One row of the public-reel directory. */
export interface PublicReelRow {
	email: string | null
	id: string
	platform: Models.public_PublicReel["platform"]
	post: { caption: string; id: string } | null
	postedAt: Date
	themeProject: { id: string; title: string } | null
	url: string
	user: { displayName: string | null; id: string; name: string | null }
}

export async function listRecentPublicReels(limit = 100): Promise<PublicReelRow[]> {
	const rows = await db.orm.public.PublicReel.orderBy([reel => reel.postedAt.desc(), reel => reel.id.desc()])
		.limit(limit)
		.select("email", "id", "platform", "postedAt", "url")
		.include("post", post => post.select("caption", "id"))
		.include("themeProject", project => project.select("id", "title"))
		.include("user", user => user.select("displayName", "id", "name"))
		.all()
	return rows.flatMap(reel => {
		if (!reel.user) {
			console.error(`[moderation] public reel ${reel.id} has no user; skipped`)
			return []
		}
		return [
			{
				email: reel.email,
				id: reel.id,
				platform: reel.platform,
				post: reel.post,
				postedAt: parseDbTimestamp(reel.postedAt),
				themeProject: reel.themeProject,
				url: reel.url,
				user: reel.user,
			},
		]
	})
}

export type ReportStatusFilter = ReportStatus | "ALL"

/** `type:id` keys let one map answer a report count regardless of which row its target names. */
type OpenReportCounts = Map<string, number>

const countKey = (type: string, id: string): string => `${type}:${id}`

/**
 * How many open reports each target in a page has.
 *
 * The queue's rows are reports, not targets: five reports on one reel arrive as five rows, so the
 * count has to be gathered separately. Five small reads are cheaper than a correlated subquery per
 * row, and the queue is capped at 50.
 */
async function openReportCountsFor(
	rows: {
		commentId: string | null
		postId: string | null
		targetUserId: string | null
		themeProjectId: string | null
		workSessionId: string | null
	}[],
): Promise<OpenReportCounts> {
	const ids = (column: "commentId" | "postId" | "targetUserId" | "themeProjectId" | "workSessionId") => {
		const found = new Set<string>()
		for (const row of rows) {
			const value = row[column]
			if (value) found.add(value)
		}
		return [...found]
	}
	const postIds = ids("postId")
	const commentIds = ids("commentId")
	const projectIds = ids("themeProjectId")
	const userIds = ids("targetUserId")
	const sessionIds = ids("workSessionId")

	const counts: OpenReportCounts = new Map()
	const add = (type: string, values: (string | null)[]) => {
		for (const value of values)
			if (value) counts.set(countKey(type, value), (counts.get(countKey(type, value)) ?? 0) + 1)
	}

	if (postIds.length > 0)
		add(
			"REEL",
			(
				await db.orm.public.ContentReport.where({ status: "OPEN" })
					.where(report => report.postId.in(postIds))
					.select("postId")
					.all()
			).map(report => report.postId),
		)
	if (commentIds.length > 0)
		add(
			"REEL_COMMENT",
			(
				await db.orm.public.ContentReport.where({ status: "OPEN" })
					.where(report => report.commentId.in(commentIds))
					.select("commentId")
					.all()
			).map(report => report.commentId),
		)
	if (projectIds.length > 0)
		add(
			"PROJECT",
			(
				await db.orm.public.ContentReport.where({ status: "OPEN" })
					.where(report => report.themeProjectId.in(projectIds))
					.select("themeProjectId")
					.all()
			).map(report => report.themeProjectId),
		)
	if (userIds.length > 0)
		add(
			"USER",
			(
				await db.orm.public.ContentReport.where({ status: "OPEN" })
					.where(report => report.targetUserId.in(userIds))
					.select("targetUserId")
					.all()
			).map(report => report.targetUserId),
		)
	if (sessionIds.length > 0)
		add(
			"DEVLOG",
			(
				await db.orm.public.ContentReport.where({ status: "OPEN" })
					.where(report => report.workSessionId.in(sessionIds))
					.select("workSessionId")
					.all()
			).map(report => report.workSessionId),
		)

	return counts
}

function openReportsFor(
	row: {
		commentId: string | null
		postId: string | null
		target: ReportTarget
		targetUserId: string | null
		themeProjectId: string | null
		workSessionId: string | null
	},
	counts: OpenReportCounts,
): number {
	const id =
		row.target === "REEL"
			? row.postId
			: row.target === "REEL_COMMENT"
				? row.commentId
				: row.target === "PROJECT"
					? row.themeProjectId
					: row.target === "USER"
						? row.targetUserId
						: row.workSessionId
	return id ? (counts.get(countKey(row.target, id)) ?? 0) : 0
}

/**
 * The moderation queue for user reports: who flagged what, why, and what staff did about it. Newest first, with the reported row's own preview and author alongside, so a report reads without opening five tabs. Cursor- paged like the audit log, so a busy queue never silently drops its tail.
 */
export async function listContentReports(
	status: ReportStatusFilter = "OPEN",
	opts: { cursor?: string; limit?: number } = {},
) {
	const limit = opts.limit ?? 50
	const position = readCursor(opts.cursor)
	const ordered = db.orm.public.ContentReport.where(status === "ALL" ? {} : { status }).orderBy([
		report => report.createdAt.desc(),
		report => report.id.desc(),
	])
	// The queue is a page rather than an API, so a cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged = position?.at ? ordered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id }) : ordered
	const rows = await paged
		.limit(limit + 1)
		.select(
			"commentId",
			"createdAt",
			"details",
			"id",
			"postId",
			"reason",
			"resolvedAt",
			"resolvedById",
			"status",
			"target",
			"targetUserId",
			"themeProjectId",
			"workSessionId",
		)
		.include("comment", comment =>
			comment
				.select("autoHiddenAt", "autoHideReportCount", "body", "deletedAt", "hiddenAt", "id", "postId")
				.include("user", user => user.select("displayName", "id", "name")),
		)
		.include("post", post =>
			post
				.select("autoHiddenAt", "autoHideReportCount", "caption", "deletedAt", "hiddenAt", "id")
				.include("user", user => user.select("displayName", "id", "name")),
		)
		.include("reporter", reporter => reporter.select("displayName", "email", "id", "name"))
		.include("themeProject", project =>
			project.select("deletedAt", "id", "title").include("user", user => user.select("displayName", "id", "name")),
		)
		.include("workSession", session =>
			session
				.select("content", "deletedAt", "id", "title")
				.include("themeProject", project =>
					project.select("id", "title").include("user", user => user.select("displayName", "id", "name")),
				),
		)
		.include("targetUser", user => user.select("displayName", "id", "name"))
		.all()
	const counts = await openReportCountsFor(rows)
	const items = rows.slice(0, limit).map(row => ({ ...row, openReports: openReportsFor(row, counts) }))
	const last = items.at(-1)
	return {
		items,
		nextCursor:
			rows.length > limit && last ? encodeCursor({ at: parseDbTimestamp(last.createdAt), id: last.id }) : null,
	}
}

/** One row of the content-report directory, with every reportable target attached. */
export type ContentReportRow = Awaited<ReturnType<typeof listContentReports>>["items"][number]

export async function countContentReports(): Promise<{ [_ in ReportStatus]: number }> {
	const groups = await db.orm.public.ContentReport.groupBy("status").aggregate(group => ({ count: group.count() }))
	const counts: { [_ in ReportStatus]: number } = { DISMISSED: 0, OPEN: 0, RESOLVED: 0 }
	for (const group of groups) counts[group.status] = group.count
	return counts
}
