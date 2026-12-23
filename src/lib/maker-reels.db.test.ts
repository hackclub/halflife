import { beforeAll, describe, expect, mock, test } from "bun:test"
import { Phase, PhaseStatus, PostStatus, Theme } from "@/lib/enums"

/**
 * Deleting, owing and restoring reels against real rows.
 *
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_maker_e2e bun --conditions=react-server test src/lib/maker-reels.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const removed: string[] = []
const r2 = await import("@/lib/uploads/r2")
void mock.module("@/lib/uploads/r2", () => ({
	...r2,
	deleteObject: (key: string) => {
		removed.push(key)
		return Promise.resolve()
	},
}))
const { deleteOwnPost, restoreComment, restorePost } = await import("@/lib/feed-moderation")
const { getOwedReelKeys, reelLockReason } = await import("@/lib/reel-gate")
const { default: db } = await import("@/lib/prisma8")
const { DAY_MS, formatDbTimestamp } = await import("@/lib/time")

const suffix = Math.random().toString(36).slice(2, 8)
const now = formatDbTimestamp(new Date())

describe.skipIf(!scratch)("maker reels", () => {
	const userId = `reels-${suffix}`
	const bannedId = `reels-banned-${suffix}`
	const key = (name: string): string => `posts/${userId}/${name}-${suffix}.mp4`
	const reel = (objectKey: string, more: { [_: string]: string | null } = {}, owner = userId) =>
		db.orm.public.Post.create({ caption: "a reel", objectKey, status: PostStatus.PUBLISHED, userId: owner, ...more })

	beforeAll(async () => {
		const settings = {
			buildSubmissionsLastDay: null,
			designSubmissionsLastDay: null,
			eventStartDate: formatDbTimestamp(new Date(Date.now() - 2 * DAY_MS)),
			programTimezone: "UTC",
		}
		await db.orm.public.ProgramSettings.upsert({
			conflictOn: { id: "singleton" },
			create: { id: "singleton", ...settings },
			update: settings,
		})
		await db.orm.public.User.create({ email: `${userId}@example.com`, id: userId })
		await db.orm.public.User.create({ bannedAt: now, email: `${bannedId}@example.com`, id: bannedId })
	})

	test("a deleted reel's file goes when nothing else uses it", async () => {
		const post = await reel(key("alone"))
		await deleteOwnPost(post.id, userId)
		expect(removed).toContain(key("alone"))
	})

	test("a file a hand-in or an entry still uses is kept", async () => {
		const project = await db.orm.public.ThemeProject.create({ theme: Theme.WARMUP, title: "Warm-up", userId })
		await db.orm.public.PhaseSubmission.create({
			demoVideoKey: key("demo"),
			phase: Phase.BUILD,
			themeProjectId: project.id,
		})
		await db.orm.public.PhaseSubmission.create({
			attachmentKeys: [key("cart")],
			phase: Phase.DESIGN,
			themeProjectId: project.id,
		})
		await db.orm.public.WorkSession.create({
			content: `![shot](https://assets.test/${key("entry")})`,
			effectiveDate: "2026-12-01",
			hoursClaimed: 1,
			phase: Phase.BUILD,
			themeProjectId: project.id,
			title: "Worked",
			weekNumber: 1,
		})
		for (const name of ["demo", "cart", "entry"]) {
			const post = await reel(key(name))
			await deleteOwnPost(post.id, userId)
			expect(removed).not.toContain(key(name))
		}
	})

	test("a warm-up's closing reel is locked while the warm-up is in review", async () => {
		const project = await db.orm.public.ThemeProject.create({
			buildStatus: PhaseStatus.in_review,
			theme: Theme.WARMUP,
			title: "Warm-up",
			userId,
			warmupPhase: Phase.BUILD,
		})
		const checkpoint = `wu-${project.id}-reel-submission`
		expect(await reelLockReason(userId, null, checkpoint)).toContain("in review")
		await db.orm.public.ThemeProject.where({ id: project.id }).updateFirst({ buildStatus: PhaseStatus.draft })
		expect(await reelLockReason(userId, null, checkpoint)).toBeNull()
	})

	test("a wiped project's deleted reel is not owed", async () => {
		const project = await db.orm.public.ThemeProject.create({ theme: Theme.PCB, title: "PCB", userId })
		const post = await reel(key("idea"), { checkpointKey: "w1-reel-idea", themeProjectId: project.id })
		await deleteOwnPost(post.id, userId)
		expect(await getOwedReelKeys(userId)).toEqual(["w1-reel-idea"])
		await db.orm.public.ThemeProject.where({ id: project.id }).updateFirst({ deletedAt: now })
		expect(await getOwedReelKeys(userId)).toEqual([])
	})

	test("a banned author's reel and comment cannot be restored one by one", async () => {
		const hidden = { hiddenAt: now, status: PostStatus.HIDDEN }
		const banned = await reel(key("banned"), hidden, bannedId)
		const own = await reel(key("own"), hidden)
		const comment = await db.orm.public.PostComment.create({
			body: "hello",
			hiddenAt: now,
			postId: own.id,
			userId: bannedId,
		})
		await expect(restorePost(banned.id)).rejects.toThrow("banned")
		await expect(restoreComment(comment.id)).rejects.toThrow("banned")
		await restorePost(own.id)
		const restored = await db.orm.public.Post.whereUnique({ id: own.id }).select("status").firstOrThrow()
		expect(restored.status).toBe(PostStatus.PUBLISHED)
	})
})
