import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, LedgerKind, PhaseStatus, Theme } from "@/lib/enums"
import { syncGrantReturnCoins } from "@/lib/grant-return-coins"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_return_coins_e2e bun --conditions=react-server test src/lib/grant-return-coins.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `return-coins-${suffix}@example.com`
const userId = `return-coins-user-${suffix}`
const projectId = (name: string): string => `return-coins-${name}-${suffix}`

const ledgerTotal = async (themeProjectId: string): Promise<number> =>
	(await db.orm.public.LedgerEntry.where({ themeProjectId }).select("amount").all()).reduce(
		(sum, row) => sum + row.amount,
		0,
	)

describe.skipIf(!scratch)("return coins", () => {
	const takeBackId = projectId("take-back")
	const noPayUpId = projectId("no-pay-up")
	const plainId = projectId("plain")
	const heldId = projectId("held")
	const mixedId = projectId("mixed")
	let batchId = ""

	beforeAll(async () => {
		await db.orm.public.User.create({ email, id: userId })
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 12_000,
		})
		batchId = batch.id
		for (const [id, title, theme] of [
			[takeBackId, "Take back", Theme.CAD],
			[noPayUpId, "No pay up", Theme.DISPLAYS],
			[plainId, "Plain", Theme.PCB],
			[heldId, "Held", Theme.SYNTH],
			[mixedId, "Mixed", Theme.BREADBOARD_COMPUTER],
		] as const)
			await db.orm.public.ThemeProject.create({
				designStatus: PhaseStatus.approved,
				grantUsd: 30,
				id,
				theme,
				tier: 1,
				title,
				userId,
			})
		const card = async (
			themeProjectId: string,
			hcbStatus: string,
			status: HcbGrantCardStatus,
			spentCents: number | null,
		): Promise<void> => {
			await db.orm.public.HcbGrantCard.create({
				amountCents: 3000,
				batchId,
				email,
				hcbCardGrantId: `cdg_${themeProjectId}-${status}`,
				hcbStatus,
				purpose: "Half Life parts",
				spentCents,
				status,
				themeProjectId,
				userId,
			})
		}
		// A staff cancel: HCB does not confirm it as a plain return.
		await card(takeBackId, "canceled", HcbGrantCardStatus.RETURNED, 2000)
		await card(noPayUpId, "canceled", HcbGrantCardStatus.RETURNED, 1000)
		await card(plainId, "canceled by maker", HcbGrantCardStatus.RETURNED, 500)
		// Paid on the cancelled card while its reissue is still live, as the 25 Nov one-off did.
		await card(heldId, "canceled", HcbGrantCardStatus.RETURNED, 0)
		await card(heldId, "active", HcbGrantCardStatus.ISSUED, null)
		await card(mixedId, "canceled by maker", HcbGrantCardStatus.RETURNED, 0)
		const entry = async (themeProjectId: string, amount: number): Promise<void> => {
			await db.orm.public.LedgerEntry.create({
				amount,
				balanceAfter: amount,
				balanceBefore: 0,
				kind: LedgerKind.GRANT_RETURN_COINS,
				themeProjectId,
				userId,
			})
		}
		await entry(takeBackId, 30)
		await entry(noPayUpId, 5)
		await entry(heldId, 33)
	})

	afterAll(async () => {
		await db.orm.public.LedgerEntry.where({ userId }).deleteAll()
		await db.orm.public.HcbGrantCard.where({ userId }).deleteAll()
		await db.orm.public.HcbGrantCardBatch.where({ id: batchId }).deleteFirst()
		await db.orm.public.ThemeProject.where({ userId }).deleteAll()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("a return HCB does not confirm is only paid down, and a plain return still pays", async () => {
		// The mixed design's older grant, from before cards were tracked, came back with $20 of its $30 spent.
		const legacy = [
			{
				grantAmountCents: 3000,
				grantId: "older",
				hcbStatus: "canceled by maker",
				returnedCents: 1000,
				returnSenderId: userId,
				themeProjectId: mixedId,
			},
		]
		const result = await syncGrantReturnCoins({ dryRun: false, legacy })
		// Its tracked card came back unspent, but the $20 the older grant spent used the same cap.
		expect(await ledgerTotal(mixedId)).toBe(10)
		await syncGrantReturnCoins({ dryRun: false, legacy })
		expect(await ledgerTotal(mixedId)).toBe(10)
		// $30 paid on a card with $20 spent: the $10 unspent is all it may keep.
		expect(await ledgerTotal(takeBackId)).toBe(10)
		// Below the cap: an unconfirmed return never pays up.
		expect(await ledgerTotal(noPayUpId)).toBe(5)
		// A plain maker return is paid as before: $30 cap less $5 spent.
		expect(await ledgerTotal(plainId)).toBe(25)
		const mine = result.overpaid.filter(row => [takeBackId, noPayUpId, plainId, heldId].includes(row.themeProjectId))
		expect(mine.map(row => [row.themeProjectId, row.over])).toEqual([[heldId, 3]])
	})
})
