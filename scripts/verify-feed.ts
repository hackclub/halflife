import { PostKind, PostStatus, Role, Theme } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { formatDbTimestamp } from "../src/lib/time"
import { createChecker } from "./lib/verify"

/**
 * End-to-end check of the Doomscroller.
 *
 * The properties worth asserting:
 *
 * 1. Counts cannot be inflated. The program pays prizes on virality, so a view or like count anyone can move by refreshing is a number that decides who gets a drawing tablet.
 *
 * 2. A reel cannot point at someone else's upload, or at a key outside the posts folder. The object key travels through the browser between the upload and the post, so the server cannot trust it.
 *
 * 3. Denormalised counts agree with the rows they summarise, including after a moderator hides something.
 *
 * Run with `bun run verify:feed` against a scratch database.
 */

const checker = createChecker()
const { check } = checker

/** Scratch fixture users, deleted in the finally below even when a check throws. */
const scratchUserIds: string[] = []

async function refused<T>(label: string, fn: () => Promise<T>): Promise<void> {
	let threw = false
	try {
		await fn()
	} catch {
		threw = true
	}
	check(label, threw, true)
}

const key = (userId: string) => `posts/${userId}/${crypto.randomUUID()}.mp4`

async function main() {
	const feed = await import("../src/lib/feed")
	const { createPost, getFeed, recordView, setLike, addComment, getComments } = feed
	const { autoHideComment, autoHidePost, deleteOwnComment, hidePost, restorePost, hideComment, deleteOwnPost } = feed

	const stamp = Date.now()
	const author = await db.orm.public.User.create({
		email: `reel-author-${stamp}@example.test`,
		name: "Author",
	})
	scratchUserIds.push(author.id)
	const viewer = await db.orm.public.User.create({
		email: `reel-viewer-${stamp}@example.test`,
		name: "Viewer",
	})
	scratchUserIds.push(viewer.id)
	const project = await db.orm.public.ThemeProject.create({
		theme: Theme.PCB,
		title: "Reel project",
		userId: author.id,
	})
	const otherProject = await db.orm.public.ThemeProject.create({
		theme: Theme.PCB,
		title: "Not yours",
		userId: viewer.id,
	})

	// ── Object key ownership ───────────────────────────────────────────────────
	await refused("cannot post someone else's upload", () =>
		createPost({
			canManageFeed: false,
			caption: "stolen",
			kind: PostKind.FREEFORM,
			objectKey: key(viewer.id),
			userId: author.id,
		}),
	)
	await refused("cannot post a key outside the posts folder", () =>
		createPost({
			canManageFeed: false,
			caption: "wrong folder",
			kind: PostKind.FREEFORM,
			objectKey: `sessions/${author.id}/whatever.mp4`,
			userId: author.id,
		}),
	)
	await refused("cannot traverse out of the prefix", () =>
		createPost({
			canManageFeed: false,
			caption: "traversal",
			kind: PostKind.FREEFORM,
			objectKey: `posts/${author.id}/../${viewer.id}/theirs.mp4`,
			userId: author.id,
		}),
	)
	await refused("cannot attach a reel to someone else's project", () =>
		createPost({
			canManageFeed: false,
			caption: "not my project",
			kind: PostKind.IDEA,
			objectKey: key(author.id),
			themeProjectId: otherProject.id,
			userId: author.id,
		}),
	)

	// ── Announcements are staff-only ───────────────────────────────────────────
	await refused("a participant cannot post an announcement", () =>
		createPost({
			canManageFeed: false,
			caption: "hi from 'HQ'",
			kind: PostKind.ANNOUNCEMENT,
			objectKey: key(author.id),
			userId: author.id,
		}),
	)

	// ── The happy path ─────────────────────────────────────────────────────────
	const post = await createPost({
		canManageFeed: false,
		caption: "Here is what I'm making",
		durationSeconds: 42,
		kind: PostKind.IDEA,
		objectKey: key(author.id),
		themeProjectId: project.id,
		userId: author.id,
	})
	check("post is published immediately", post.publishedAt !== null, true)
	check("kind recorded for the checkpoint lookup", post.kind, PostKind.IDEA)
	check("starts with no engagement", [post.viewCount, post.likeCount, post.commentCount], [0, 0, 0])

	// ── Views ──────────────────────────────────────────────────────────────────
	check("first view counts", await recordView(post.id, viewer.id), 1)
	check("the same viewer again does not", await recordView(post.id, viewer.id), 1)
	check("a third refresh still does not", await recordView(post.id, viewer.id), 1)
	check("a different viewer does", await recordView(post.id, author.id), 2)
	const { viewRows } = await db.orm.public.PostView.where({ postId: post.id }).aggregate(a => ({
		viewRows: a.count(),
	}))
	check("view rows match the count", viewRows, 2)

	// ── Likes ──────────────────────────────────────────────────────────────────
	const liked = await setLike(post.id, viewer.id, true)
	check("liking works", [liked.likeCount, liked.likedByMe], [1, true])
	const again = await setLike(post.id, viewer.id, true)
	check("liking twice is idempotent", again.likeCount, 1)
	const unliked = await setLike(post.id, viewer.id, false)
	check("unliking works", [unliked.likeCount, unliked.likedByMe], [0, false])
	const unlikedAgain = await setLike(post.id, viewer.id, false)
	check("unliking twice does not go negative", unlikedAgain.likeCount, 0)
	await setLike(post.id, viewer.id, true)
	const { likeRows } = await db.orm.public.PostLike.where({ postId: post.id }).aggregate(a => ({
		likeRows: a.count(),
	}))
	check("like rows match the count", likeRows, 1)

	// ── Comments ───────────────────────────────────────────────────────────────
	const commentA = await addComment(post.id, viewer.id, "This rules")
	const commentB = await addComment(post.id, author.id, "thanks!")
	const afterComments = await db.orm.public.Post.whereUnique({ id: post.id }).select("commentCount").firstOrThrow()
	check("comment count tracks comments", afterComments.commentCount, 2)

	const visibleComments = await getComments(post.id, viewer.id, { limit: 25 })
	check("both comments are visible", visibleComments.items.length, 2)
	// Newest first: commentB was written after commentA, so it leads the thread and commentA sits under it. The viewer wrote commentA, not commentB.
	check("the newest comment is first", visibleComments.items[0]?.id, commentB.id)
	check("authorship is marked for the viewer", visibleComments.items[1]?.mine, true)

	await deleteOwnComment(commentB.id, author.id)
	const afterDelete = await db.orm.public.Post.whereUnique({ id: post.id }).select("commentCount").firstOrThrow()
	check("deleting a comment decrements", afterDelete.commentCount, 1)

	await refused("cannot delete someone else's comment", () => deleteOwnComment(commentA.id, author.id))

	await hideComment(commentA.id, author.id, "off topic")
	const afterHide = await db.orm.public.Post.whereUnique({ id: post.id }).select("commentCount").firstOrThrow()
	check("hiding a comment decrements too", afterHide.commentCount, 0)
	const afterHideList = await getComments(post.id, viewer.id, { limit: 25 })
	check("a hidden comment leaves the thread", afterHideList.items.length, 0)

	// ── The feed itself ────────────────────────────────────────────────────────
	const staff = await db.orm.public.User.create({ email: `hq-${stamp}@example.test`, name: "HQ" })
	scratchUserIds.push(staff.id)
	const announcement = await createPost({
		canManageFeed: true,
		caption: "Week 1 starts now",
		kind: PostKind.ANNOUNCEMENT,
		objectKey: key(staff.id),
		userId: staff.id,
	})

	const notAdmin = await getFeed(viewer.id, { limit: 25 })
	check("a non-admin's post does not lead", notAdmin.leading.length, 0)
	check("so it is paged with the rest", notAdmin.items.length, 2)

	await db.orm.public.UserRole.create({ role: Role.ADMIN, userId: staff.id })
	const page = await getFeed(viewer.id, { limit: 25, timeZone: "Asia/Kolkata" })
	check("an admin's reel from today leads", page.leading.length, 1)
	check("the leading one is the announcement", page.leading[0]?.kind, PostKind.ANNOUNCEMENT)
	check("and it is not paged twice", page.items.length, 1)
	check("the viewer's like is reflected", page.items[0]?.likedByMe, true)
	check("the author's streak rides along", typeof page.items[0]?.author.streak, "number")

	// From the next day it goes back to its place by date.
	const posted = new Date()
	await db.orm.public.Post.where({ id: announcement.id }).update({
		publishedAt: formatDbTimestamp(new Date(posted.getTime() - 3 * 24 * 60 * 60 * 1000)),
	})
	const later = await getFeed(viewer.id, { limit: 25 })
	check("an older admin reel no longer leads", later.leading.length, 0)
	check("it is paged by date, after the newer reel", later.items.at(-1)?.id, announcement.id)
	await db.orm.public.Post.where({ id: announcement.id }).update({
		publishedAt: formatDbTimestamp(posted),
	})

	// ── Moderation ─────────────────────────────────────────────────────────────
	await hidePost(post.id, staff.id, "not related to the program")
	const hiddenFeed = await getFeed(viewer.id, { limit: 25 })
	check("a hidden reel leaves the feed", hiddenFeed.items.length, 0)

	await restorePost(post.id)
	const restoredFeed = await getFeed(viewer.id, { limit: 25 })
	check("restoring puts it back", restoredFeed.items.length, 1)

	// Automatic takedown uses the same visible predicate, and restoring it clears the marker so a later staff restore is not mistaken for a report decision.
	const autoHidden = await db.transaction(tx => autoHidePost(tx, post.id, 3))
	check("the threshold hides the reel", autoHidden, true)
	const autoRow = await db.orm.public.Post.whereUnique({ id: post.id })
		.select("autoHiddenAt", "autoHideReportCount", "hiddenById", "status")
		.firstOrThrow()
	check("the hide is stamped as automatic", autoRow.autoHiddenAt !== null, true)
	check("with the count that did it", autoRow.autoHideReportCount, 3)
	check("and no staff member behind it", autoRow.hiddenById, null)
	check("it leaves the feed", (await getFeed(viewer.id, { limit: 25 })).items.length, 0)
	await restorePost(post.id)
	const restoredAuto = await db.orm.public.Post.whereUnique({ id: post.id })
		.select("autoHiddenAt", "autoHideReportCount", "status")
		.firstOrThrow()
	check(
		"restoring clears the automatic marker",
		[restoredAuto.autoHiddenAt, restoredAuto.autoHideReportCount],
		[null, null],
	)
	check("and publishes it again", restoredAuto.status, PostStatus.PUBLISHED)

	const autoComment = await addComment(post.id, viewer.id, "auto hidden comment")
	check("a comment can be auto-hidden too", await db.transaction(tx => autoHideComment(tx, autoComment.id, 3)), true)
	const autoCommentRow = await db.orm.public.PostComment.whereUnique({ id: autoComment.id })
		.select("autoHiddenAt", "hiddenAt")
		.firstOrThrow()
	check("the comment carries the marker", autoCommentRow.autoHiddenAt !== null, true)
	check("and leaves the thread", (await getComments(post.id, viewer.id, { limit: 25 })).items.length, 0)

	await deleteOwnPost(post.id, author.id)
	const deletedFeed = await getFeed(viewer.id, { limit: 25 })
	check("a deleted reel leaves the feed", deletedFeed.items.length, 0)
	const stillThere = await db.orm.public.Post.whereUnique({ id: post.id }).select("deletedAt", "status").firstOrThrow()
	check("deletion is soft", stillThere.status, PostStatus.REMOVED)
	check("and stamped", stillThere.deletedAt !== null, true)

	console.log(
		checker.failureCount() === 0 ? "\nAll feed checks passed." : `\n${checker.failureCount()} check(s) failed.`,
	)
	process.exitCode = checker.failureCount() === 0 ? 0 : 1
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	// Scratch fixtures are deleted even when a check threw mid-run, reverse order so dependents go first.
	for (const id of scratchUserIds.toReversed())
		await db.orm.public.User.where({ id })
			.delete()
			.catch(() => undefined)
	await db.close()
}
