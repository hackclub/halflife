import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import { listPastReviews } from "@/lib/queries/review-history"
import type { ReviewViewer } from "@/lib/review-platform/types"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_reviews_e2e bun --conditions=react-server test src/lib/queries/review-history.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const id = (name: string): string => `past-reviews-${name}-${suffix}`

const at = (minute: number): string => `2026-12-01 10:0${minute}:00.000`

const viewer = (over: Partial<ReviewViewer> = {}): ReviewViewer => ({
	canOverride: false,
	canReviewHours: false,
	canReviewUnified: false,
	canSetGrant: false,
	displayName: "Reviewer",
	id: id("reviewer"),
	isAdmin: false,
	seesEmail: false,
	seesRiskFlags: false,
	...over,
})

const projectId = id("project")

const texts = async (filters: Parameters<typeof listPastReviews>[0]): Promise<string[]> =>
	(await listPastReviews({ projectId, ...filters }, { limit: 2 }, viewer())).items.map(item => item.feedback)

describe.skipIf(!scratch)("past reviews", () => {
	const page = { limit: 2 }

	beforeAll(async () => {
		for (const name of ["maker", "reviewer"])
			await db.orm.public.User.create({ email: `${id(name)}@example.com`, id: id(name), name })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.in_review,
			id: projectId,
			theme: Theme.PCB,
			title: `Lamp ${suffix}`,
			userId: id("maker"),
		})
		await db.orm.public.PhaseSubmission.create({
			id: id("submission"),
			phase: Phase.DESIGN,
			themeProjectId: projectId,
		})
		const base = { reviewerId: id("reviewer"), submissionId: id("submission") }
		await db.orm.public.SubmissionReview.create({
			...base,
			createdAt: at(1),
			feedback: "voided",
			id: id("voided"),
			invalidated: true,
			result: ReviewResult.REJECTED,
			voidedAt: at(2),
		})
		await db.orm.public.SubmissionReview.create({
			...base,
			createdAt: at(3),
			feedback: "reversed",
			id: id("reversed"),
			invalidated: true,
			invalidatedAt: at(4),
			result: ReviewResult.RETURNED,
		})
		await db.orm.public.SubmissionReview.create({
			...base,
			createdAt: at(5),
			feedback: "held",
			frozenApprovedHours: 6,
			id: id("held"),
			reason: "internal",
			result: ReviewResult.APPROVED,
		})
	})

	afterAll(async () => {
		for (const name of ["maker", "reviewer"])
			await db.orm.public.ThemeProject.where({ userId: id(name) }).deleteAndCount()
		for (const name of ["maker", "reviewer"]) await db.orm.public.User.where({ id: id(name) }).deleteAndCount()
	})

	test("lists standing and reversed decisions newest first, without voided reviews or internal notes", async () => {
		const { count, items } = await listPastReviews({ projectId }, page, viewer())
		expect(count).toBe(2)
		expect(items.map(item => [item.feedback, item.state])).toEqual([
			["held", "standing"],
			["reversed", "reversed"],
		])
		expect(items[0]).toMatchObject({ approvedHours: 6, awaitingT2: true, internalNote: null })
	})

	test("an admin pages through every decision, voided ones included, with internal notes", async () => {
		const admin = viewer({ id: id("admin"), isAdmin: true, seesRiskFlags: true })
		const first = await listPastReviews({ projectId }, page, admin)
		expect(first.count).toBe(3)
		expect(first.items[0]?.internalNote).toBe("internal")
		const second = await listPastReviews({ projectId }, { cursor: first.nextCursor ?? "", limit: 2 }, admin)
		expect(second.items.map(item => item.feedback)).toEqual(["voided"])
		expect(second.nextCursor).toBeNull()
	})

	test("the filters narrow the list", async () => {
		expect(await texts({ state: "reversed" })).toEqual(["reversed"])
		expect(await texts({ result: ReviewResult.APPROVED })).toEqual(["held"])
		expect(await texts({ phase: Phase.BUILD })).toEqual([])
		expect(await texts({ mine: true, q: `lamp ${suffix}`, reviewer: "review" })).toEqual(["held", "reversed"])
		expect(await texts({ to: new Date("2026-12-01T10:04:00.000Z") })).toEqual(["reversed"])
	})

	test("the maker never sees reviews of their own project", async () => {
		expect((await listPastReviews({ projectId }, page, viewer({ id: id("maker"), isAdmin: true }))).items).toEqual([])
	})
})
