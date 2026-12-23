import "server-only"
import { AuditAction } from "@/lib/audit"
import { appendLedgerEntry } from "@/lib/currency"
import { CoinBucket, LedgerKind } from "@/lib/enums"
import type { DbOrTx } from "@/lib/prisma8"
import { type PrizeTopUp, prizeTopUpFrom, returnablePrizeTopUpCoins } from "@/lib/prize-top-up-coins-policy"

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
 * Give back the coins a buyer paid to top up a prize card that was cancelled unspent.
 *
 * Runs in the cancel's transaction, after the buyer's credit lock. What went back before is taken off what is owed, so a repeated cancel returns nothing. `heldCoins` is what the buyer paid and did not get back, because HCB could not confirm that top-up.
 */
export async function returnPrizeTopUpCoins(
	tx: DbOrTx,
	card: {
		actorId: string
		cardId: string
		/** What HCB said the card had been granted, or null when it was not read. */
		grantedCents: number | null
		orderId: string
		orderNumber: number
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
	const paid = paidFrom(CoinBucket.BANKED) + paidFrom(CoinBucket.SPENDABLE)
	const returnedBefore = rows.filter(row => row.note?.startsWith(RETURN_NOTE)).reduce((sum, row) => sum + row.amount, 0)

	const topUps = (await loadPrizeTopUps(tx, [card.orderId])).get(card.cardId) ?? []
	const owed = Math.max(0, returnablePrizeTopUpCoins(topUps, card.grantedCents) - returnedBefore)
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
	const returnedCoins = owed - remaining
	return { heldCoins: paid - returnedCoins, returnedCoins }
}
