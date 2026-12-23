import "server-only"
import { AuditAction } from "@/lib/audit"
import { appendLedgerEntry, lockUserCredit } from "@/lib/currency"
import { CoinBucket, HcbGrantCardStatus, LedgerKind } from "@/lib/enums"
import { isPayableReturn } from "@/lib/grant-return-coins"
import db, { type DbOrTx } from "@/lib/prisma8"
import {
	type PrizeTopUp,
	prizeTopUpFrom,
	returnablePrizeTopUpCoins,
	unspentPrizeTopUpCoins,
} from "@/lib/prize-top-up-coins-policy"

/** Every audited top-up of the prize cards on these orders, oldest first, by card id. */
export async function loadPrizeTopUps(conn: DbOrTx, orderIds: readonly string[]): Promise<Map<string, PrizeTopUp[]>> {
	const byCard = new Map<string, PrizeTopUp[]>()
	if (orderIds.length === 0) return byCard
	const rows = await conn.orm.public.AuditLog.where({ action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD })
		.where(row => row.targetId.in([...orderIds]))
		.orderBy([row => row.createdAt.asc(), row => row.id.asc()])
		.select("metadata")
		.all()
	for (const { metadata } of rows) {
		const topUp = prizeTopUpFrom(metadata)
		if (topUp) byCard.set(topUp.cardId, [...(byCard.get(topUp.cardId) ?? []), topUp])
	}
	return byCard
}

/** Names the order on every ledger row a prize top-up writes. The rows have no order link (see `CoinCharge`), so the note is how they are found again. */
export const prizeTopUpNote = (orderNumber: number): string => `for order #${orderNumber}`

/** Starts the note on a row giving top-up coins back, which is how a second cancel knows they went back already. */
const RETURN_NOTE = "Unspent prize card top-up returned"

/**
 * Give back the unspent coins a buyer paid to top up a prize card, once it is cancelled by staff or handed back. What the order itself cost is not part of this, and is not paid as coins.
 *
 * Runs in the caller's transaction, after the buyer's credit lock. What went back before is taken off what is owed, so a repeat returns nothing. `heldCoins` is what stays taken because HCB could not confirm a top-up or say what the card was given.
 */
export async function returnPrizeTopUpCoins(
	tx: DbOrTx,
	card: {
		/** The admin cancelling it, or null for the sync. */
		actorId: string | null
		cardId: string
		/** Everything HCB ever put on the card, or null when it did not say. */
		grantedCents: number | null
		orderId: string
		orderNumber: number
		spentCents: number
		userId: string
	},
): Promise<{ heldCoins: number; returnedCoins: number }> {
	const named = new RegExp(`${prizeTopUpNote(card.orderNumber)}(?!\\d)`)
	const entries = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, userId: card.userId })
		.where(row => row.themeProjectId.isNull())
		.select("amount", "bucket", "note")
		.all()
	const rows = entries.filter(row => row.note !== null && named.test(row.note))
	const paidFrom = (bucket: CoinBucket): number =>
		Math.max(0, -rows.filter(row => row.bucket === bucket).reduce((sum, row) => sum + row.amount, 0))
	const returnedBefore = rows.filter(row => row.note?.startsWith(RETURN_NOTE)).reduce((sum, row) => sum + row.amount, 0)

	const topUps = (await loadPrizeTopUps(tx, [card.orderId])).get(card.cardId) ?? []
	const returnable = returnablePrizeTopUpCoins(topUps, card.grantedCents)
	const owed = Math.max(0, unspentPrizeTopUpCoins(returnable, card.grantedCents, card.spentCents) - returnedBefore)
	let remaining = owed
	// A top-up takes spendable coins first, so the unspent end of it is what came out of banked.
	for (const bucket of [CoinBucket.BANKED, CoinBucket.SPENDABLE]) {
		const amount = Math.min(paidFrom(bucket), remaining)
		if (amount === 0) continue
		await appendLedgerEntry(tx, {
			amount,
			bucket,
			createdById: card.actorId,
			kind: LedgerKind.PARTS_TOP_UP,
			note: `${RETURN_NOTE} ${prizeTopUpNote(card.orderNumber)}`,
			userId: card.userId,
		})
		remaining -= amount
	}
	const charged = topUps.reduce((sum, topUp) => sum + topUp.chargedCoins, 0)
	// Without HCB's figure, what is left on a card that was spent from cannot be worked out, so all of it is held.
	const heldCoins = card.spentCents > 0 && card.grantedCents === null ? charged : charged - returnable
	return { heldCoins, returnedCoins: owed - remaining }
}

/** A prize card HCB shows as handed back, with the totals its disbursements add up to. */
export interface PrizeCardReturn {
	cardId: string
	grantedCents: number
	hcbStatus: string | null
	spentCents: number
}

/**
 * Give back the unspent top-up coins on every prize card its buyer handed back.
 *
 * Only the returns a parts card is paid for count: a conversion to a reimbursement, or a cancel on HCB nobody can be matched to, pays nothing. Reconciled like the parts cards, so a re-run pays nothing twice.
 */
export async function syncPrizeTopUpReturns(returns: readonly PrizeCardReturn[]): Promise<number> {
	const byCard = new Map(returns.filter(card => isPayableReturn(card.hcbStatus)).map(card => [card.cardId, card]))
	if (byCard.size === 0) return 0
	const cards = await db.orm.public.HcbShopGrantCard.where({ status: HcbGrantCardStatus.RETURNED })
		.where(card => card.id.in([...byCard.keys()]))
		.select("id")
		.include("shopOrder", order => order.select("id", "orderNumber", "userId"))
		.all()
	const topUps = await loadPrizeTopUps(
		db,
		cards.flatMap(card => card.shopOrder?.id ?? []),
	)
	let coins = 0
	for (const { id, shopOrder } of cards) {
		const card = byCard.get(id)
		if (!card || !shopOrder || !topUps.get(id)?.some(topUp => topUp.chargedCoins > 0)) continue
		coins += await db.transaction(async tx => {
			await lockUserCredit(tx, shopOrder.userId)
			const { returnedCoins } = await returnPrizeTopUpCoins(tx, {
				...card,
				actorId: null,
				orderId: shopOrder.id,
				orderNumber: shopOrder.orderNumber,
				userId: shopOrder.userId,
			})
			return returnedCoins
		})
	}
	return coins
}
