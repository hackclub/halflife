import { describe, expect, test } from "bun:test"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getProjectPage } from "@/lib/queries/project-page"
import { formatDbTimestamp } from "@/lib/time"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_maker_e2e bun --conditions=react-server test src/lib/queries/project-page.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)

describe.skipIf(!scratch)("getProjectPage", () => {
	test("a closed dispute never carries who closed it", async () => {
		const makerId = `page-maker-${suffix}`
		const reviewerId = `page-reviewer-${suffix}`
		const now = formatDbTimestamp(new Date())
		for (const id of [makerId, reviewerId]) await db.orm.public.User.create({ email: `${id}@example.com`, id })
		const project = await db.orm.public.ThemeProject.create({
			designReviewedById: reviewerId,
			designStatus: PhaseStatus.rejected,
			theme: Theme.PCB,
			title: "PCB",
			userId: makerId,
		})
		const submission = await db.orm.public.PhaseSubmission.create({
			phase: Phase.DESIGN,
			resolvedAt: now,
			resolvedResult: ReviewResult.REJECTED,
			themeProjectId: project.id,
		})
		await db.orm.public.ReviewDispute.create({
			note: "please look again",
			outcome: "stood",
			resolvedAt: now,
			resolvedById: reviewerId,
			submissionId: submission.id,
			userId: makerId,
		})
		const page = JSON.stringify(await getProjectPage(makerId, project.id))
		expect(page).toContain("please look again")
		expect(page).not.toContain(reviewerId)
	})
})
