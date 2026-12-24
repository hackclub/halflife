import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { once } from "node:events"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { z } from "zod"
import { AuditAction } from "@/lib/audit"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, LedgerKind, PhaseStatus, Theme } from "@/lib/enums"
import { reissueRefundedCards } from "@/lib/grant-card-reissue"
import {
	previewCoinSwap,
	previewConvertedReissue,
	reissueConvertedCard,
	swapCoinsForGrant,
} from "@/lib/grant-card-swap"
import { syncGrantReturnCoins } from "@/lib/grant-return-coins"
import { syncBufferTopUps } from "@/lib/hcb-buffer-topups"
import { HCB_SYSTEM_USER_ID, MAKER_RETURN_STATUS } from "@/lib/hcb-disbursements"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database, against a fake HCB served here.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_reissue_e2e bun --conditions=react-server test src/lib/grant-card-reissue.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const email = `reissue-${suffix}@example.com`
const userId = `reissue-user-${suffix}`
const projectId = `reissue-project-${suffix}`

interface FakeGrant {
	amountCents: number
	balanceCents?: number
	cardId?: string
	disbursements: { amount_cents: number; created_at: string; memo: string; sender: { id: string } }[]
	id: string
	status: string
}

const grants: FakeGrant[] = []
const grantRequestSchema = z.object({ amount_cents: z.number(), email: z.string(), purpose: z.string() })
const created: z.infer<typeof grantRequestSchema>[] = []

const body = (grant: FakeGrant): object => ({
	amount_cents: grant.amountCents,
	balance_cents: grant.balanceCents,
	card_id: grant.cardId ?? null,
	disbursements: grant.disbursements,
	email,
	id: grant.id,
	purpose: "Half Life parts",
	status: grant.status,
	user: { email, id: "usr_maker" },
})

/** The fake HCB: creates a grant, lists them, or reads one. */
async function answer(req: IncomingMessage): Promise<[number, object]> {
	const pathname = (req.url ?? "").split("?")[0] ?? ""
	if (pathname.endsWith("/card_grants") && req.method === "POST") {
		let text = ""
		for await (const chunk of req) text += chunk
		const sent = grantRequestSchema.parse(JSON.parse(text))
		created.push(sent)
		const grant: FakeGrant = {
			amountCents: sent.amount_cents,
			disbursements: [move(sent.amount_cents, new Date().toISOString(), "Grant to Maker", "usr_team")],
			id: `cdg_new${created.length}${suffix}`,
			status: "active",
		}
		grants.push(grant)
		return [201, body(grant)]
	}
	if (pathname.endsWith("/card_grants")) return [200, grants.map(body)]
	const one = grants.find(g => pathname.includes(g.id.replace("cdg_", "")))
	return [200, one ? body(one) : { users: [] }]
}

async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const [status, json] = await answer(req)
	res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json))
}

const move = (amount: number, at: string, memo: string, sender: string) => ({
	amount_cents: amount,
	created_at: at,
	memo,
	sender: { id: sender },
})

const run = async (dryRun = false) => {
	const buffer = await syncBufferTopUps({ dryRun })
	const reissues = await reissueRefundedCards({ dryRun, refunds: buffer.refunds })
	const coins = await syncGrantReturnCoins({
		dryRun,
		held: reissues.held,
		heldRefunds: reissues.heldRefunds,
		pending: buffer.pendingReturns,
	})
	return { coins, reissues }
}

const coinTotal = async (): Promise<number> =>
	(await db.orm.public.LedgerEntry.where({ userId }).select("amount").all()).reduce((sum, r) => sum + r.amount, 0)

describe.skipIf(!scratch)("reissuing a refunded grant card", () => {
	let server: Server
	const env = { ...process.env }

	beforeAll(async () => {
		server = createServer((req, res) => void respond(req, res))
		server.listen(0)
		await once(server, "listening")
		const address = server.address()
		if (typeof address !== "object" || !address) throw new Error("The fake HCB is not listening on a port")
		Object.assign(process.env, {
			HCB_ACCESS_TOKEN: "fake",
			HCB_BASE_URL: `http://localhost:${address.port}`,
			HCB_ORG_SLUG: "fake-org",
			SKIP_YSWS_VERIFICATION_CHECK: "true",
		})

		await db.orm.public.User.create({ email, id: userId })
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: projectId,
			theme: Theme.PCB,
			tier: 3,
			title: "Refund test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: suffix,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 3000,
		})
		await db.orm.public.HcbGrantCard.create({
			amountCents: 3000,
			batchId: batch.id,
			email,
			hcbCardGrantId: `cdg_old${suffix}`,
			purpose: "Half Life parts",
			status: HcbGrantCardStatus.ISSUED,
			themeProjectId: projectId,
			userId,
		})
		grants.push({
			amountCents: 3000,
			disbursements: [
				move(3000, "2026-12-15T00:00:00Z", "Grant to Maker", "usr_team"),
				move(276, "2026-12-16T00:00:00Z", "Returning canceled grant to Maker", "usr_maker"),
			],
			id: `cdg_old${suffix}`,
			status: "canceled",
		})
	})

	afterAll(async () => {
		process.env = env
		server.close()
		await db.orm.public.LedgerEntry.where({ userId }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: projectId }).deleteFirst()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("a return with nothing refunded pays only the unspent coins", async () => {
		const { reissues } = await run()
		expect(reissues.outcomes).toEqual([])
		expect(await coinTotal()).toBe(2)
	})

	test("a dry run reports a swept refund and sends nothing", async () => {
		grants[0]?.disbursements.push(
			move(2724, "2026-12-21T00:00:00Z", "Return of funds from canceled grant to Maker", HCB_SYSTEM_USER_ID),
		)
		const { coins, reissues } = await run(true)
		expect(reissues.outcomes.map(o => [o.amountCents, o.reason])).toEqual([[2724, null]])
		expect(coins.coinsWritten).toBe(0)
		expect(created).toEqual([])
	})

	test("a swept refund is sent once as a new card, and not paid as coins", async () => {
		await run()
		await run()
		expect(created.map(c => [c.amount_cents, c.email, c.purpose])).toEqual([[2724, email, "Half Life parts"]])
		expect(await coinTotal()).toBe(2)
		const cards = await db.orm.public.HcbGrantCard.where({ themeProjectId: projectId }).all()
		expect(cards.map(c => c.status).toSorted()).toEqual([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.RETURNED])
	})

	test("a refund already paid as coins is not also sent as a card", async () => {
		const old = await db.orm.public.HcbGrantCard.where({ hcbCardGrantId: `cdg_old${suffix}` }).first()
		await db.orm.public.HcbGrantCard.where({ reissueOfId: old?.id ?? "", themeProjectId: projectId }).deleteFirst()
		grants.splice(1)
		await db.orm.public.LedgerEntry.create({
			amount: 28,
			balanceAfter: 30,
			balanceBefore: 2,
			kind: LedgerKind.GRANT_RETURN_COINS,
			themeProjectId: projectId,
			userId,
		})
		const { reissues } = await run()
		expect(reissues.outcomes.map(o => o.reason)).toEqual(["The refund was already paid as coins"])
		expect(created).toHaveLength(1)
		expect(await coinTotal()).toBe(30)
	})

	test("a card cancelled with nothing left on it pays the unspent cap", async () => {
		const emptyProjectId = `${projectId}-empty`
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: emptyProjectId,
			theme: Theme.CAD,
			tier: 1,
			title: "Empty card test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: `${suffix}-empty`,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 2442,
		})
		await db.orm.public.HcbGrantCard.create({
			amountCents: 2442,
			batchId: batch.id,
			email,
			hcbCardGrantId: `cdg_empty${suffix}`,
			purpose: "Half Life parts",
			status: HcbGrantCardStatus.ISSUED,
			themeProjectId: emptyProjectId,
			userId,
		})
		grants.push({
			amountCents: 2040,
			balanceCents: 0,
			cardId: "crd_empty",
			disbursements: [
				move(2442, "2026-11-10T00:00:00Z", "Grant to Maker", "usr_team"),
				move(402, "2026-11-24T00:00:00Z", "Return of funds from grant to Maker", "usr_team"),
			],
			id: `cdg_empty${suffix}`,
			status: "canceled",
		})
		const before = await coinTotal()
		await run()
		await run()
		expect(await coinTotal()).toBe(before + 9)
		await db.orm.public.LedgerEntry.where({ themeProjectId: emptyProjectId }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: emptyProjectId }).deleteFirst()
	})

	test("a refund on a topped-up card is sent as a card and not also paid as top-up coins", async () => {
		const toppedId = `${projectId}-topped`
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: toppedId,
			theme: Theme.SYNTH,
			tier: 1,
			title: "Topped-up test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: `${suffix}-topped`,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 3000,
		})
		const card = await db.orm.public.HcbGrantCard.create({
			amountCents: 3000,
			batchId: batch.id,
			email,
			hcbCardGrantId: `cdg_topped${suffix}`,
			purpose: "Half Life parts",
			status: HcbGrantCardStatus.ISSUED,
			themeProjectId: toppedId,
			userId,
		})
		await db.orm.public.AuditLog.create({
			action: AuditAction.ADMIN_TOP_UP_GRANT_CARD,
			metadata: { cardId: card.id, chargedCoins: 17, grantedAfterCents: 5000 },
			targetId: toppedId,
			targetType: "ThemeProject",
		})
		await db.orm.public.LedgerEntry.create({
			amount: -17,
			balanceAfter: 0,
			balanceBefore: 17,
			kind: LedgerKind.PARTS_TOP_UP,
			themeProjectId: toppedId,
			userId,
		})
		const grant: FakeGrant = {
			amountCents: 5000,
			cardId: "crd_topped",
			disbursements: [
				move(3000, "2026-12-15T00:00:00Z", "Grant to Maker", "usr_team"),
				move(2000, "2026-12-15T01:00:00Z", "Topup of grant to Maker", "usr_team"),
				move(500, "2026-12-16T00:00:00Z", "Returning canceled grant to Maker", "usr_maker"),
			],
			id: `cdg_topped${suffix}`,
			status: "canceled",
		}
		grants.push(grant)
		const topUpCoins = async (): Promise<number> =>
			(await db.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId: toppedId }).all()).reduce(
				(sum, row) => sum + row.amount,
				0,
			)
		await run()
		expect(await topUpCoins()).toBe(-12)

		grant.disbursements.push(
			move(2000, "2026-12-21T00:00:00Z", "Return of funds from canceled grant to Maker", HCB_SYSTEM_USER_ID),
		)
		const sentBefore = created.length
		// With sending off, the refund is only held.
		const buffer = await syncBufferTopUps({ dryRun: false })
		const { held, heldRefunds } = await reissueRefundedCards({ dryRun: true, refunds: buffer.refunds })
		await syncGrantReturnCoins({ dryRun: false, held, heldRefunds })
		expect(await topUpCoins()).toBe(-12)

		await run()
		await run()
		expect(created.slice(sentBefore).map(c => c.amount_cents)).toEqual([2000])
		expect(await topUpCoins()).toBe(-12)
		await db.orm.public.LedgerEntry.where({ themeProjectId: toppedId }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: toppedId }).deleteFirst()
	})

	test("a returned card's coins are swapped back for a new grant, and paid again when it comes back", async () => {
		const swapId = `${projectId}-swap`
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: swapId,
			theme: Theme.DISPLAYS,
			tier: 1,
			title: "Swap test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: `${suffix}-swap`,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 2000,
		})
		const card = await db.orm.public.HcbGrantCard.create({
			amountCents: 2000,
			batchId: batch.id,
			email,
			hcbCardGrantId: `cdg_swap${suffix}`,
			hcbStatus: MAKER_RETURN_STATUS,
			purpose: "Half Life parts",
			spentCents: 1549,
			status: HcbGrantCardStatus.RETURNED,
			themeProjectId: swapId,
			userId,
		})
		const coins = async (): Promise<number> =>
			(await db.orm.public.LedgerEntry.where({ themeProjectId: swapId }).all()).reduce((sum, r) => sum + r.amount, 0)
		await run()
		expect(await coins()).toBe(14)

		expect(await previewCoinSwap(card.id)).toMatchObject({ amountCents: 1451, coinsToTake: 14, spentCents: 1549 })
		expect(await previewCoinSwap(card.id, 500)).toMatchObject({ amountCents: 500, coinsToTake: 5 })
		await expect(previewCoinSwap(card.id, 1452)).rejects.toThrow("Only $14.51")

		// Earlier tests deleted their card rows, which would leave their grants looking sent by hand.
		grants.length = 0
		const sentBefore = created.length
		const swapped = await swapCoinsForGrant(card.id, undefined, { email: null, id: userId })
		expect(created.slice(sentBefore).map(c => c.amount_cents)).toEqual([1451])
		await run()
		expect(await coins()).toBe(0)
		await expect(swapCoinsForGrant(card.id, undefined, { email: null, id: userId })).rejects.toThrow()

		await db.orm.public.HcbGrantCard.where({ id: swapped.cardId }).updateFirst({
			hcbStatus: MAKER_RETURN_STATUS,
			spentCents: 0,
			status: HcbGrantCardStatus.RETURNED,
		})
		await syncGrantReturnCoins({ dryRun: false })
		expect(await coins()).toBe(14)
		await db.orm.public.LedgerEntry.where({ themeProjectId: swapId }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: swapId }).deleteFirst()
	})

	test("a converted card is sent again, and the new card's unspent part is paid as coins", async () => {
		const convertedId = `${projectId}-converted`
		await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			id: convertedId,
			theme: Theme.BREADBOARD_COMPUTER,
			tier: 1,
			title: "Converted test",
			userId,
		})
		const batch = await db.orm.public.HcbGrantCardBatch.create({
			fingerprint: `${suffix}-converted`,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents: 2000,
		})
		const card = await db.orm.public.HcbGrantCard.create({
			amountCents: 2000,
			batchId: batch.id,
			email,
			hcbCardGrantId: `cdg_converted${suffix}`,
			hcbStatus: "canceled",
			purpose: "Half Life parts",
			spentCents: 500,
			status: HcbGrantCardStatus.RETURNED,
			themeProjectId: convertedId,
			userId,
		})
		const coins = async (): Promise<number> =>
			(await db.orm.public.LedgerEntry.where({ themeProjectId: convertedId }).all()).reduce(
				(sum, r) => sum + r.amount,
				0,
			)
		await run()
		expect(await coins()).toBe(0)
		await expect(previewCoinSwap(card.id)).rejects.toThrow("no coins to swap")
		// Capped at what was on the card, not the $25 left of the grant.
		expect(await previewConvertedReissue(card.id)).toMatchObject({ amountCents: 1500, coinsToTake: 0 })

		grants.length = 0
		const sent = await reissueConvertedCard(card.id, undefined, { email: null, id: userId })
		await db.orm.public.HcbGrantCard.where({ id: sent.cardId }).updateFirst({
			hcbStatus: MAKER_RETURN_STATUS,
			spentCents: 0,
			status: HcbGrantCardStatus.RETURNED,
		})
		await syncGrantReturnCoins({ dryRun: false })
		expect(await coins()).toBe(25)
		await db.orm.public.LedgerEntry.where({ themeProjectId: convertedId }).deleteAll()
		await db.orm.public.ThemeProject.where({ id: convertedId }).deleteFirst()
	})
})
