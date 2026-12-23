import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { PhaseStatus, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import {
	liveRecordedCents,
	liveRowIdsByProject,
	recordStarterCards,
	replaceStarterCard,
} from "@/lib/starter-card-records"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_starter_e2e bun --conditions=react-server test src/lib/starter-card-records.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `starter-${suffix}@example.com`
const userId = `starter-user-${suffix}`
const projectId = `starter-project-${suffix}`

const rowIds = async (): Promise<string[]> => (await liveRowIdsByProject([projectId])).get(projectId) ?? []

describe.skipIf(!scratch)("replacing a starter's recorded card", () => {
	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			id: projectId,
			theme: Theme.PCB,
			tier: 3,
			title: "Starter test",
			userId,
		})
		await recordStarterCards([{ amountCents: 2000, email, projectId }])
	})

	afterAll(async () => {
		await db.orm.public.ThemeProject.where({ id: projectId }).deleteFirst()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("a new row that cannot be recorded leaves the old one live", async () => {
		const missing = { amountCents: 3000, email, projectId: `no-such-${suffix}` }
		await expect(replaceStarterCard(await rowIds(), "test", missing)).rejects.toThrow()
		expect((await liveRecordedCents([projectId])).get(projectId)).toBe(2000)
	})

	test("the new total takes the old row's place", async () => {
		await replaceStarterCard(await rowIds(), "test", { amountCents: 3000, email, projectId })
		expect(await rowIds()).toHaveLength(1)
		expect((await liveRecordedCents([projectId])).get(projectId)).toBe(3000)
	})
})
