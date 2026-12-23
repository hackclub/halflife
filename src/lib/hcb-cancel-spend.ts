import "server-only"
import { HttpError } from "@/lib/errors"
import { listCardGrantDisbursements, listOrganizationUserIds, readCardGrantSpend, spentCentsFromSpend } from "@/lib/hcb"
import { GRANT_WITHDRAWAL_MEMO_PREFIX, grantedCentsFromDisbursements, paidOutCents } from "@/lib/hcb-disbursements"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"

/**
 * What a card grant has spent, for the paths that settle or price one while it is live.
 *
 * A card's own total misses money that left the grant without a purchase: Printing Legion is paid by a withdrawal it makes itself (see `FULFILMENT_PAYEE_USER_IDS`), and that is spend. Left out, a cancelled card reads as unspent and the same money is paid again.
 */

/** What HCB's disbursements say about a grant beyond its card. */
export interface GrantMovements {
	/** Everything HCB ever put on the grant, before any withdrawal. Null when HCB names no amount first given. */
	grantedCents: number | null
	/** What withdrawals paid out for parts, which is spend. */
	paidOutCents: number
	/** Whether anyone has moved money out, so that the grant's current amount is less than it was given. */
	withdrawn: boolean
}

/** Read a grant's movements. Throws when HCB cannot list them, so an unread payment is never taken for none. */
export async function readGrantMovements(grantHashid: string): Promise<GrantMovements> {
	const read = await listCardGrantDisbursements(fullGrantId(bareGrantId(grantHashid)))
	if (read.kind === "unreadable")
		throw new HttpError("CONFLICT", "HCB could not list what has moved in and out of this grant. Try again shortly")
	const withdrawn = read.rows.some(row => row.memo?.startsWith(GRANT_WITHDRAWAL_MEMO_PREFIX))
	return {
		grantedCents: grantedCentsFromDisbursements(read.rows),
		// The team is only needed to tell whose withdrawal it was.
		paidOutCents: withdrawn ? paidOutCents(read.rows, await listOrganizationUserIds()) : 0,
		withdrawn,
	}
}

/**
 * What a card has spent, for the cancel paths: the figure already recorded on the row when there is one (a retry reuses it), else a fresh read from HCB. Null when HCB cannot say, which both callers refuse on rather than cancelling blind.
 *
 * The caller persists a fresh figure before cancelling, on its own table: HCB cannot be un-cancelled, so recording first means a failure between the two steps leaves the spend known.
 */
export async function readSpendBeforeCancel(
	knownSpentCents: number | null,
	hcbCardGrantId: string,
): Promise<number | null> {
	if (knownSpentCents !== null) return knownSpentCents
	const onCard = spentCentsFromSpend(await readCardGrantSpend(hcbCardGrantId))
	return onCard === null ? null : onCard + (await readGrantMovements(hcbCardGrantId)).paidOutCents
}

/**
 * The post-cancel spend re-read: spend can land between the pre-cancel read and HCB executing the cancel, and the recorded figure is what reissue and refund netting trust, so the larger of the two stands. An unreadable re-read keeps the pre-cancel figure rather than failing a cancel that has already happened.
 *
 * Only the card's own total and what was paid out count here. A cancel empties the grant's balance and leaves its amount, so the amount less the balance would read as fully spent.
 */
export async function rereadSpendAfterCancel(hcbCardGrantId: string, spentCents: number): Promise<number> {
	try {
		const onCard = (await readCardGrantSpend(hcbCardGrantId)).spentCents
		if (onCard === null) return spentCents
		return Math.max(spentCents, onCard + (await readGrantMovements(hcbCardGrantId)).paidOutCents)
	} catch {
		return spentCents
	}
}
