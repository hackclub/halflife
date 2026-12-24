import type { GrantDisbursement } from "@/lib/hcb"

/**
 * What the disbursements on one HCB card grant say: what it was given, what came back, and who sent it back.
 *
 * HCB names each kind only in its memo, so the memo prefixes here are the whole vocabulary. Pure, so the rules can be tested without HCB or the database.
 */

/** HCB's memo for a top-up into a grant. Withdrawals and returns use other memos and are not buffer top-ups. */
export const BUFFER_TOPUP_MEMO_PREFIX = "Topup of grant to "

/** HCB's memo for the disbursement that funded a grant, before any top-up or withdrawal. */
export const GRANT_ISSUE_MEMO_PREFIX = "Grant to "

/** HCB's memo for the balance going back to the organisation, after the grant was cancelled. */
export const GRANT_RETURN_MEMO_PREFIX = "Returning canceled grant to "

/** HCB's memo for the balance going back to the organisation, after the grant expired. Seen in the sync's report, never acted on. */
export const GRANT_EXPIRY_MEMO_PREFIX = "Returning expired grant to "

/** HCB's memo for a balance returned without a cancel, as an admin cancelling a grant before it was activated sees it. */
export const GRANT_FUNDS_RETURN_MEMO_PREFIX = "Return of funds from grant to "

/** HCB's memo for a balance returned from a grant that was already cancelled, as an admin withdrawal on a cancelled grant sees it. */
export const GRANT_FUNDS_RETURN_CANCELED_MEMO_PREFIX = "Return of funds from canceled grant to "

/** HCB's memo for someone moving part of a grant out, before any cancel. Whether it was money back or paid out depends on who requested it. */
export const GRANT_WITHDRAWAL_MEMO_PREFIX = "Withdrawal from grant to "

/**
 * HCB's own system account. HCB sends a return under this account whenever a cancel names no user: a conversion to a
 * reimbursement, a card burned by its cardholder, and the weekly sweep of a cancelled grant's leftover balance. The same
 * account therefore cannot show that the maker asked for the return, so its returns are held. Matched by id: the name
 * "HCB" is not something an account can be trusted to keep.
 */
export const HCB_SYSTEM_USER_ID = "usr_ZBtVvG"

/**
 * HCB accounts that grants pay for parts, by id: a withdrawal they requested is spend, not money back.
 *
 * Printing Legion's account is a manager of YSWS - Half Life, so the team check alone would take the money paid to it back out of the maker's coins. Matched by id: a name is not something an account can be trusted to keep.
 */
export const FULFILMENT_PAYEE_USER_IDS: ReadonlySet<string> = new Set(["usr_RKt626g"])

/** The status a grant's row takes when the maker themselves handed the balance back. Only a maker's own return is paid. */
export const MAKER_RETURN_STATUS = "canceled by maker"

/** The status a grant's row takes when HCB cancelled it before its card was activated, so nothing was ever spent. */
export const PRE_ACTIVATION_STATUS = "canceled before activation"

/**
 * The status an activated grant's row takes when it was cancelled with nothing left on it. HCB only sends money back when there is a balance, so there is no disbursement to say who cancelled it. It cannot have been a conversion to a reimbursement, which needs a balance.
 */
export const EMPTY_CANCEL_STATUS = "canceled with nothing left"

/**
 * Whether a returned card earns coins: only its maker's own return, one cancelled before activation, or one cancelled with nothing left on it.
 *
 * Before activation nothing was spent, so the whole cap is unspent. With nothing left, whatever of the cap was not spent never came back through the card. A conversion to a reimbursement is requested by someone other than the maker, so it never gets these statuses and is left out on purpose.
 */
export const isPayableReturn = (hcbStatus: string | null): boolean =>
	hcbStatus === PRE_ACTIVATION_STATUS || hcbStatus === EMPTY_CANCEL_STATUS || hcbStatus === MAKER_RETURN_STATUS

/**
 * The status a returned grant's row takes. A grant cancelled before activation and a maker's own return are payable.
 * Anything else, such as an admin cancel or a conversion to a reimbursement, keeps HCB's own status and is held.
 */
export function returnHcbStatus(input: {
	grantStatus: string | null
	makerRequested: boolean
	preActivation: boolean
	emptyCancel?: boolean
}): string | null {
	if (input.preActivation) return PRE_ACTIVATION_STATUS
	if (input.emptyCancel) return EMPTY_CANCEL_STATUS
	if (input.makerRequested && input.grantStatus === "canceled") return MAKER_RETURN_STATUS
	return input.grantStatus
}

export interface GrantReturn {
	disbursement: GrantDisbursement
	/** True when the money came back because the grant expired, not because the maker handed it back. */
	expired: boolean
}

/**
 * The disbursement that returned a grant's balance, preferring a hand-back to an expiry. HCB reports the amount
 * unsigned, with the direction only in the memo, so the memo is what tells a return apart.
 */
export function grantReturn(disbursements: readonly GrantDisbursement[]): GrantReturn | null {
	const dated = disbursements.filter(d => typeof d.createdAt === "string")
	const canceled = dated.find(d => d.memo?.startsWith(GRANT_RETURN_MEMO_PREFIX))
	if (canceled) return { disbursement: canceled, expired: false }
	const expired = dated.find(d => d.memo?.startsWith(GRANT_EXPIRY_MEMO_PREFIX))
	return expired ? { disbursement: expired, expired: true } : null
}

/**
 * When a grant's unspent balance went back to the organisation, or null when it did not.
 *
 * The money has left the card, so the card is finished either way. Who cancelled it is HCB's business; the site records that the grant was returned, and that the project has been paid once.
 */
export function grantReturnedAt(disbursements: readonly GrantDisbursement[]): string | null {
	const found = grantReturn(disbursements)
	return found !== null && !found.expired ? (found.disbursement.createdAt ?? null) : null
}

/** The disbursement that returned a grant's balance under HCB's funds-return memo, or null when there is none. */
export function fundsReturn(disbursements: readonly GrantDisbursement[]): GrantDisbursement | null {
	return (
		disbursements.find(
			d =>
				typeof d.createdAt === "string"
				&& (d.memo?.startsWith(GRANT_FUNDS_RETURN_MEMO_PREFIX)
					// oxlint-disable-next-line typescript/prefer-nullish-coalescing -- boolean or: ?? would stop at false and miss the second prefix
					|| d.memo?.startsWith(GRANT_FUNDS_RETURN_CANCELED_MEMO_PREFIX)),
		) ?? null
	)
}

/**
 * Whether a withdrawal took money back to the organisation, rather than paying it out. A member of the organisation's HCB team requests an admin takeback; a withdrawal by anyone else, such as a fulfilment payee, paid for parts.
 *
 * One HCB gives no requester for is not taken as money back, so it is never paid as coins.
 */
export function isAdminTakeback(disbursement: GrantDisbursement, teamUserIds: ReadonlySet<string>): boolean {
	const { senderId } = disbursement
	return senderId !== null && teamUserIds.has(senderId) && !FULFILMENT_PAYEE_USER_IDS.has(senderId)
}

/** What withdrawals paid out of a grant for parts, in cents: every one that did not take money back to the organisation (see `isAdminTakeback`). */
export const paidOutCents = (disbursements: readonly GrantDisbursement[], teamUserIds: ReadonlySet<string>): number =>
	disbursements
		.filter(d => d.memo?.startsWith(GRANT_WITHDRAWAL_MEMO_PREFIX) && !isAdminTakeback(d, teamUserIds))
		.reduce((sum, d) => sum + Math.abs(d.amountCents), 0)

/**
 * Everything HCB sent back to the organisation from a grant, in cents: hand-backs, expiries, funds returns and admin withdrawals, each counted once by magnitude.
 *
 * A withdrawal lowers the grant's amount on HCB without a cancel, and a balance can come back in more than one disbursement, so spend measured from what was granted has to take every one of them off.
 * A withdrawal that paid for parts rather than going back to the organisation is spend, not money back (see `isAdminTakeback`).
 */
export function moneyBackCents(disbursements: readonly GrantDisbursement[], teamUserIds: ReadonlySet<string>): number {
	const prefixes = [
		GRANT_RETURN_MEMO_PREFIX,
		GRANT_EXPIRY_MEMO_PREFIX,
		GRANT_FUNDS_RETURN_MEMO_PREFIX,
		GRANT_FUNDS_RETURN_CANCELED_MEMO_PREFIX,
		GRANT_WITHDRAWAL_MEMO_PREFIX,
	]
	let total = 0
	for (const disbursement of disbursements) {
		if (!prefixes.some(prefix => disbursement.memo?.startsWith(prefix))) continue
		if (disbursement.memo?.startsWith(GRANT_WITHDRAWAL_MEMO_PREFIX) && !isAdminTakeback(disbursement, teamUserIds))
			continue
		total += Math.abs(disbursement.amountCents)
	}
	return total
}

/**
 * Money that reached a grant after its maker returned it, such as a merchant's refund, and has since gone back to the organisation. HCB sweeps what is left on a cancelled grant under its own system account, so only a sweep later than the maker's return counts. Money still on the grant is not counted until it is swept.
 */
export function refundSweptCents(disbursements: readonly GrantDisbursement[]): number {
	const returnedAt = grantReturnedAt(disbursements)
	if (returnedAt === null) return 0
	const after = Date.parse(returnedAt)
	const prefixes = [GRANT_RETURN_MEMO_PREFIX, GRANT_FUNDS_RETURN_MEMO_PREFIX, GRANT_FUNDS_RETURN_CANCELED_MEMO_PREFIX]
	let total = 0
	for (const d of disbursements) {
		if (d.senderId !== HCB_SYSTEM_USER_ID || d.createdAt === null || Date.parse(d.createdAt) <= after) continue
		if (prefixes.some(prefix => d.memo?.startsWith(prefix))) total += Math.abs(d.amountCents)
	}
	return total
}

export type ReturnedBy = "maker" | "other" | "unknown"

/**
 * The same question as `returnedBy`, asked of HCB's user ids rather than emails. An email is only present when HCB sends
 * one, so this is the check to trust once the ids are seen to match.
 */
export function returnedById(senderId: string | null, ownerId: string | null): ReturnedBy {
	if (senderId === null || ownerId === null) return "unknown"
	return senderId === ownerId ? "maker" : "other"
}

/**
 * Whether a return counts as the maker's: only one sent from the grant's own account. A return from HCB's system account
 * is held, and so is an admin's own account.
 */
export function returnedByMaker(senderId: string | null, ownerId: string | null): boolean {
	return returnedById(senderId, ownerId) === "maker"
}

/**
 * Who asked HCB for the return: the maker themselves, someone else, or HCB did not say. Only the email is compared, so
 * nothing else about the sender is kept.
 */
export function returnedBy(senderEmail: string | null, grantEmail: string | null): ReturnedBy {
	if (senderEmail === null) return "unknown"
	return senderEmail.trim().toLowerCase() === grantEmail?.trim().toLowerCase() ? "maker" : "other"
}

/**
 * A disbursement's kind for the report: its memo without the name after "to" or "from", so "Grant to Ellie" reads as
 * "Grant". Null memos read as "no memo".
 */
export function memoKind(memo: string | null): string {
	if (memo === null) return "no memo"
	return memo.replace(/ (to|from) .*$/, "")
}

/**
 * What a card spent, from HCB's own totals: everything the grant was given (its original amount, every top-up, and any
 * amount above the tier) less the balance HCB sent back. Spend cannot be read from the card once it is returned, so this
 * is the figure the coin pass uses. Null when the totals do not add up, so the design is skipped rather than guessed at.
 */
export function spentFromReturn(grantedCents: number, returnedCents: number): number | null {
	const spent = grantedCents - returnedCents
	return spent < 0 ? null : spent
}

/** What HCB first gave a grant, from disbursements already read: the amount on its "Grant to …" disbursement. */
export const issuedGrantCents = (disbursements: readonly GrantDisbursement[]): number | null =>
	disbursements.find(d => d.memo?.startsWith(GRANT_ISSUE_MEMO_PREFIX) && d.amountCents > 0)?.amountCents ?? null

/**
 * Everything HCB granted a card, from disbursements already read: what it first gave the grant plus every top-up
 * that landed on it, whether the top-up came from the buffer or from Half Life itself, since both land under the
 * same memo. Purchases, withdrawals and returns are not granted money and never count here.
 *
 * The card row's amount cannot stand in for the first figure: a row written for the amount a grant was planned at,
 * such as a CSV export row, already includes top-ups HCB added later (a $10 PCB grant since topped up to its $28.53
 * planned total carries $28.53 on its row), so adding those top-ups to the row amount counts them twice. Null when
 * HCB names no amount first given, so the caller falls back rather than guessing.
 */
export function grantedCentsFromDisbursements(disbursements: readonly GrantDisbursement[]): number | null {
	const issued = issuedGrantCents(disbursements)
	if (issued === null) return null
	const topUps = disbursements
		.filter(d => d.amountCents > 0 && d.memo?.startsWith(BUFFER_TOPUP_MEMO_PREFIX))
		.reduce((sum, d) => sum + d.amountCents, 0)
	return issued + topUps
}
