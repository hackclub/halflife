import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { AuditAction } from "@/lib/audit"
import { appendLedgerEntry, getBalances } from "@/lib/currency"
import { CoinBucket, HcbGrantCardBatchStatus, HcbGrantCardStatus, LedgerKind, PhaseStatus, Theme } from "@/lib/enums"
import { cancelGrantCard } from "@/lib/grant-card-actions"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database, with HCB's answers served by a stand-in fetch.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_cancel_e2e bun --conditions=react-server test src/lib/grant-card-cancel.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `cancel-${suffix}@example.com`
const userId = `cancel-user-${suffix}`
const admin = { email: "staff@example.com", id: `cancel-staff-${suffix}` }

describe.skipIf(!scratch)("cancelling a topped-up design card", () => {
	const env = { ...process.env }
	const realFetch = globalThis.fetch
	let batchId = ""
	let spentCents = 0

	beforeAll(async () => {
		Object.assign(process.env, {
			HCB_ACCESS_TOKEN: "fake",
			HCB_BASE_URL: "http://hcb.invalid",
			HCB_ORG_SLUG: "fake-org",
		})
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the HCB client only ever calls it with a URL string
		globalThis.fetch = ((url: string) =>
			Promise.resolve(
				Response.json(
					new URL(url).pathname.startsWith("/api/v4/cards/")
						? { total_spent_cents: spentCents }
						: {
								amount_cents: 5000,
								balance_cents: 5000 - spentCents,
								card_id: "crd_1",
								disbursements: [],
								email,
								id: "cdg_1",
							},
				),
			)) as unknown as typeof globalThis.fetch
		await db.orm.public.User.create({ email, id: userId })
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 6000,
		})
		batchId = batch.id
		await db.transaction(async tx => {
			const seed = { kind: LedgerKind.ADMIN_ADJUSTMENT, note: "seed", userId }
			await appendLedgerEntry(tx, { ...seed, amount: 10 })
			await appendLedgerEntry(tx, { ...seed, amount: 100, bucket: CoinBucket.BANKED })
		})
	})

	afterAll(async () => {
		process.env = env
		globalThis.fetch = realFetch
		await db.orm.public.LedgerEntry.where({ userId }).deleteAll()
		await db.orm.public.HcbGrantCard.where({ userId }).deleteAll()
		await db.orm.public.HcbGrantCardBatch.where({ id: batchId }).deleteFirst()
		await db.orm.public.AuditLog.where({ actorId: admin.id }).deleteAndCount()
		await db.orm.public.ThemeProject.where({ userId }).deleteAll()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	/** A $30 tier card topped up to $50, which charged 17 coins: $3 of it is the free margin. */
	async function toppedUpCard(theme: Theme): Promise<string> {
		const project = await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			theme,
			tier: 1,
			title: "Cancel test",
			userId,
		})
		const card = await db.orm.public.HcbGrantCard.create({
			amountCents: 3000,
			batchId,
			email,
			hcbCardGrantId: `cdg_${project.id}`,
			purpose: "Half Life parts",
			status: HcbGrantCardStatus.ISSUED,
			themeProjectId: project.id,
			userId,
		})
		await db.transaction(async tx => {
			const charge = { kind: LedgerKind.PARTS_TOP_UP, note: "top-up", themeProjectId: project.id, userId }
			await appendLedgerEntry(tx, { ...charge, amount: -5 })
			await appendLedgerEntry(tx, { ...charge, amount: -12, bucket: CoinBucket.BANKED })
		})
		await db.orm.public.AuditLog.create({
			action: AuditAction.ADMIN_TOP_UP_GRANT_CARD,
			actorId: admin.id,
			metadata: { cardId: card.id, chargedCoins: 17, grantedAfterCents: 5000 },
			targetId: project.id,
			targetType: "ThemeProject",
		})
		return card.id
	}

	/** The coins cancelling gives back, by pot. */
	async function cancelledCoins(theme: Theme, spent: number): Promise<{ banked: number; spendable: number }> {
		spentCents = spent
		const id = await toppedUpCard(theme)
		const before = await getBalances(db, userId)
		// Twice at once and once more after: only the cancel that settles the card pays.
		await Promise.allSettled([cancelGrantCard(id, admin), cancelGrantCard(id, admin)])
		await cancelGrantCard(id, admin)
		const after = await getBalances(db, userId)
		return { banked: after.banked - before.banked, spendable: after.spendable - before.spendable }
	}

	test("an unspent card gives every top-up coin back to the pots that paid, once", async () => {
		expect(await cancelledCoins(Theme.CAD, 0)).toEqual({ banked: 12, spendable: 5 })
	})

	test("a partly spent card gives back a coin per dollar left", async () => {
		expect(await cancelledCoins(Theme.PCB, 4000)).toEqual({ banked: 10, spendable: 0 })
	})

	test("a spent card gives none back", async () => {
		expect(await cancelledCoins(Theme.SYNTH, 5000)).toEqual({ banked: 0, spendable: 0 })
	})
})
