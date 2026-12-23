import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PhaseStatus, Theme } from "@/lib/enums"
import { MAKER_RETURN_STATUS } from "@/lib/hcb-disbursements"
import { markCardReturned } from "@/lib/hcb-grant-returns"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_buffer_e2e bun --conditions=react-server test src/lib/hcb-buffer-topups.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `buffer-${suffix}@example.com`
const userId = `buffer-user-${suffix}`
const themeProjectId = `buffer-project-${suffix}`

describe.skipIf(!scratch)("marking a card returned", () => {
	let cardId = ""

	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: themeProjectId,
			theme: Theme.PCB,
			tier: 1,
			title: "Buffer test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 3000,
		})
		cardId = (
			await db.orm.public.HcbGrantCard.create({
				amountCents: 3000,
				batchId: batch.id,
				email,
				hcbCardGrantId: `cdg_${suffix}`,
				spentCents: 1200,
				status: HcbGrantCardStatus.CANCELED,
				themeProjectId,
				userId,
			})
		).id
	})

	afterAll(async () => {
		await db.orm.public.ThemeProject.where({ id: themeProjectId }).deleteFirst()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	const card = () => db.orm.public.HcbGrantCard.whereUnique({ id: cardId }).select("spentCents", "status").first()

	test("a card cancelled since the sync read it stays cancelled", async () => {
		const at = "2026-12-20T00:00:00Z"
		expect(await markCardReturned("project", cardId, at, MAKER_RETURN_STATUS, 0)).toBe(false)
		expect(await card()).toEqual({ spentCents: 1200, status: HcbGrantCardStatus.CANCELED })

		await db.orm.public.HcbGrantCard.where({ id: cardId }).updateFirst({ status: HcbGrantCardStatus.ISSUED })
		expect(await markCardReturned("project", cardId, at, MAKER_RETURN_STATUS, 900)).toBe(true)
		expect(await card()).toEqual({ spentCents: 900, status: HcbGrantCardStatus.RETURNED })
	})
})
