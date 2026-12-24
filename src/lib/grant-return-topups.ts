import "server-only"
import { AuditAction } from "@/lib/audit"
import { appendLedgerEntry, CoinBucket, lockUserCredit } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind } from "@/lib/enums"
import type { GrantReturnCoinsResult, ReturnedDesignCard } from "@/lib/grant-return-coins"
import { isPayableReturn, PRE_ACTIVATION_STATUS } from "@/lib/hcb-disbursements"
import db, { type DbOrTx } from "@/lib/prisma8"
import { isRecord } from "@/lib/unknown"

/** Starts the note on every ledger row giving back top-up coins, which is how a later run knows what was already given back. */
const TOP_UP_RETURN_NOTE = "Unspent grant card top-up returned"

/**
 * The top-up coins a returned card gives back: one for each whole dollar left on it, up to what the maker paid for its top-ups.
 *
 * Coins are only ever charged for money past the tier limit and its buffer, so a top-up inside those charged nothing and gives nothing back.
 */
export function topUpReturnCoins(chargedCoins: number, grantedCents: number, spentCents: number): number {
	return Math.max(0, Math.min(chargedCoins, Math.floor((grantedCents - spentCents) / 100)))
}

/** One card's top-ups: the coins its maker paid for them, and what HCB had put on the card in all after the last, withdrawals included. */
export interface TopUpCharge {
	chargedCoins: number
	grantedCents: number
}

/** The top-ups recorded on these projects' cards, by card row id. */
async function topUpChargesByCard(projectIds: readonly string[]): Promise<Map<string, TopUpCharge>> {
	const charges = new Map<string, TopUpCharge>()
	if (projectIds.length === 0) return charges
	const topUps = await db.orm.public.AuditLog.where({ action: AuditAction.ADMIN_TOP_UP_GRANT_CARD })
		.where(row => row.targetId.in([...projectIds]))
		.select("metadata")
		.all()
	for (const { metadata } of topUps) {
		if (!isRecord(metadata) || typeof metadata.cardId !== "string") continue
		if (typeof metadata.chargedCoins !== "number" || typeof metadata.grantedAfterCents !== "number") continue
		const charge = charges.get(metadata.cardId)
		// HCB's amount is less what was paid out of the grant, which counts as spent, so it goes back on.
		const paidOut = typeof metadata.paidOutCents === "number" ? metadata.paidOutCents : 0
		charges.set(metadata.cardId, {
			chargedCoins: (charge?.chargedCoins ?? 0) + metadata.chargedCoins,
			grantedCents: Math.max(charge?.grantedCents ?? 0, metadata.grantedAfterCents + paidOut),
		})
	}
	return charges
}

/** The card a returned card's refund was sent on. */
export interface ReissuedCard {
	amountCents: number
	hcbStatus: string | null
	id: string
	spentCents: number | null
	status: HcbGrantCardStatus
}

/**
 * What a returned card has spent once its refund is followed: a refund lowers the card's own spend, but one that went back to the maker as a new card is still with them. A new card returned in turn counts only what it spent.
 */
export function spentWithReissues(
	card: { id: string; spentCents: number },
	reissues: ReadonlyMap<string, ReissuedCard>,
	heldRefunds: ReadonlyMap<string, number>,
): number {
	const own = card.spentCents + (heldRefunds.get(card.id) ?? 0)
	const next = reissues.get(card.id)
	if (!next) return own
	if (next.status !== HcbGrantCardStatus.RETURNED || !isPayableReturn(next.hcbStatus) || next.spentCents === null)
		return own + next.amountCents
	return own + spentWithReissues({ id: next.id, spentCents: next.spentCents }, reissues, heldRefunds)
}

/** The cards refunds on these projects were sent on, by the returned card's row id. An attempt HCB never confirmed is left out: its refund is still held. */
async function reissuesByReturnedCard(projectIds: readonly string[]): Promise<Map<string, ReissuedCard>> {
	const rows = await db.orm.public.HcbGrantCard.where(row => row.themeProjectId.in([...projectIds]))
		.where(row => row.reissueOfId.isNotNull())
		.where(row => row.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.RETURNED, HcbGrantCardStatus.CANCELED]))
		.select("amountCents", "hcbStatus", "id", "reissueOfId", "spentCents", "status")
		.all()
	const reissues = new Map<string, ReissuedCard>()
	for (const row of rows) if (row.reissueOfId !== null) reissues.set(row.reissueOfId, row)
	return reissues
}

/**
 * Write top-up coins back into the pots that paid for them, never more than a project's top-ups still have outstanding, and return how many went back.
 *
 * `rows` is every `PARTS_TOP_UP` ledger row of the project, read under the maker's credit lock.
 */
async function payBackTopUpCoins(
	tx: DbOrTx,
	rows: readonly { amount: number; bucket: CoinBucket }[],
	coins: number,
	entry: { createdById?: string; note: string; themeProjectId: string; userId: string },
): Promise<number> {
	let remaining = coins
	// A top-up takes spendable coins first, so the unspent end of it is what came out of banked.
	for (const bucket of [CoinBucket.BANKED, CoinBucket.SPENDABLE]) {
		const paid = -rows.filter(row => row.bucket === bucket).reduce((sum, row) => sum + row.amount, 0)
		const amount = Math.min(Math.max(paid, 0), remaining)
		if (amount === 0) continue
		await appendLedgerEntry(tx, { ...entry, amount, bucket, kind: LedgerKind.PARTS_TOP_UP })
		remaining -= amount
	}
	return coins - remaining
}

/**
 * Give back the unspent coins a maker paid to top up a card staff are cancelling, by the same rule as a card its maker returns.
 *
 * Runs in the cancel's transaction, after the maker's credit lock, and only for the cancel that settled the card, so it pays once. Its note is not `TOP_UP_RETURN_NOTE`: the hourly run nets those against returned cards only, and would take this off what another card is owed.
 */
export async function returnCancelledTopUpCoins(
	tx: DbOrTx,
	card: { actorId: string; id: string; spentCents: number; themeProjectId: string; userId: string },
): Promise<number> {
	const { themeProjectId, userId } = card
	const charge = (await topUpChargesByCard([themeProjectId])).get(card.id)
	const coins = charge ? topUpReturnCoins(charge.chargedCoins, charge.grantedCents, card.spentCents) : 0
	if (coins === 0) return 0
	const rows = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
		.select("amount", "bucket")
		.all()
	return payBackTopUpCoins(tx, rows, coins, {
		createdById: card.actorId,
		note: "Unspent top-up coins returned: the grant card was cancelled",
		themeProjectId,
		userId,
	})
}

const isTopUpReturn = (note: string | null): boolean => note?.startsWith(TOP_UP_RETURN_NOTE) ?? false

/**
 * Give back the coins makers paid to top up cards they have since returned.
 *
 * Kept apart from the return coins in `grant-return-coins`: those are the organisation's money, while these were the maker's own, so no state of the design holds them back.
 */
export async function refundReturnedTopUps(
	returned: readonly ReturnedDesignCard[],
	heldRefunds: ReadonlyMap<string, number>,
	dryRun: boolean,
	result: GrantReturnCoinsResult,
): Promise<void> {
	const cards = returned.filter(card => isPayableReturn(card.hcbStatus))
	const ids = [...new Set(cards.map(card => card.themeProjectId))]
	if (ids.length === 0) return
	const charges = await topUpChargesByCard(ids)
	if (charges.size === 0) return
	const reissues = await reissuesByReturnedCard(ids)
	// Read again: the pass above may have just recorded what a card spent.
	const spends = await db.orm.public.HcbGrantCard.where(row => row.id.in(cards.map(card => card.id)))
		.select("id", "spentCents")
		.all()
	const spendById = new Map(spends.map(row => [row.id, row.spentCents]))

	const owed = new Map<string, { coins: number; userId: string }>()
	for (const card of cards) {
		const spentCents =
			card.spentCents ?? spendById.get(card.id) ?? (card.hcbStatus === PRE_ACTIVATION_STATUS ? 0 : null)
		if (spentCents === null) continue
		const charge = charges.get(card.id)
		if (!charge) continue
		const kept = spentWithReissues({ id: card.id, spentCents }, reissues, heldRefunds)
		const coins = topUpReturnCoins(charge.chargedCoins, charge.grantedCents, kept)
		if (coins === 0) continue
		owed.set(card.themeProjectId, {
			coins: (owed.get(card.themeProjectId)?.coins ?? 0) + coins,
			userId: card.userId,
		})
	}

	for (const [themeProjectId, { coins, userId }] of owed) {
		const written = await db.transaction(async tx => {
			await lockUserCredit(tx, userId)
			const rows = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
				.select("amount", "bucket", "note")
				.all()
			const remaining = coins - rows.filter(row => isTopUpReturn(row.note)).reduce((sum, row) => sum + row.amount, 0)
			if (remaining <= 0) return 0
			if (dryRun) return remaining
			return payBackTopUpCoins(tx, rows, remaining, {
				note: `${TOP_UP_RETURN_NOTE} with the card`,
				themeProjectId,
				userId,
			})
		})
		if (written === 0) continue
		result.projectsPaid += 1
		result.coinsWritten += written
	}
}

/** Whether top-up coins already given back on a project cover this refund, so that a card would pay it a second time. */
export async function refundPaidAsTopUpCoins(
	themeProjectId: string,
	returned: { id: string; spentCents: number | null },
	refundCents: number,
): Promise<boolean> {
	const paid = (
		await db.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
			.select("amount", "note")
			.all()
	)
		.filter(row => isTopUpReturn(row.note))
		.reduce((sum, row) => sum + row.amount, 0)
	if (paid <= 0) return false
	const charges = await topUpChargesByCard([themeProjectId])
	const reissues = await reissuesByReturnedCard([themeProjectId])
	const heldRefunds = new Map([[returned.id, refundCents]])
	const cards = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.RETURNED, themeProjectId })
		.select("id", "spentCents")
		.all()
	let owed = 0
	for (const card of cards) {
		const charge = charges.get(card.id)
		if (!charge) continue
		const spentCents = (card.id === returned.id ? returned.spentCents : null) ?? card.spentCents ?? 0
		const kept = spentWithReissues({ id: card.id, spentCents }, reissues, heldRefunds)
		owed += topUpReturnCoins(charge.chargedCoins, charge.grantedCents, kept)
	}
	return paid > owed
}
