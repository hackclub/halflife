import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Phase, PhaseStatus, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import { findUnchecked, syncRobert } from "@/lib/telescreen"

/**
 * Which hand-ins the Telescreen job sends again, with Robert stood in.
 *
 * Runs only against a throwaway, migrated `*_e2e` database, as `review-money.db.test.ts` does.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")

const userId = `telescreen-${crypto.randomUUID().slice(0, 8)}`
const robertId = `robert-${userId}`
const realFetch = globalThis.fetch
const realKey = process.env.ROBERT_API_KEY

const robertProjects = (): Promise<Response> =>
	Promise.resolve(Response.json({ projects: [{ id: robertId, state: "awaiting_review" }], total: 1 }))

describe.skipIf(!scratch)("findUnchecked", () => {
	beforeAll(() => {
		process.env.ROBERT_API_KEY = "test"
		globalThis.fetch = Object.assign(robertProjects, { preconnect: () => undefined })
	})
	afterAll(async () => {
		globalThis.fetch = realFetch
		if (realKey === undefined) delete process.env.ROBERT_API_KEY
		else process.env.ROBERT_API_KEY = realKey
		await db.orm.public.ThemeProject.where({ userId }).deleteAndCount()
		await db.orm.public.User.where({ id: userId }).deleteAndCount()
	})

	test("still lists a resend that failed over an hour ago after a sync", async () => {
		await db.orm.public.User.create({ email: `${userId}@example.com`, id: userId })
		const project = await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.in_review,
			theme: Theme.PCB,
			userId,
		})
		await db.orm.public.PhaseSubmission.create({ phase: Phase.DESIGN, themeProjectId: project.id })
		const failedAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString().slice(0, -1)
		await db.orm.public.TelescreenCheck.create({
			robertError: "Robert is down",
			robertId,
			submittedAt: failedAt,
			themeProjectId: project.id,
			updatedAt: failedAt,
		})
		expect((await findUnchecked()).robert).toContain(project.id)
		expect(await syncRobert()).toEqual({ failed: 0, updated: 1 })
		expect((await findUnchecked()).robert).toContain(project.id)
	})
})
