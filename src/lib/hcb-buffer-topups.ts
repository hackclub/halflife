import "server-only"
import { HcbGrantCardStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import {
	type GrantDisbursement,
	type HcbCardGrantSummary,
	listCardGrantDisbursements,
	listOrganizationCardGrants,
	listOrganizationUserIds,
	readCardGrantSpend,
} from "@/lib/hcb"
import { type CardTable, type LegacyProjectKey, type LiveCardRef, loadCardIndexes } from "@/lib/hcb-buffer-indexes"
import { bareGrantId } from "@/lib/hcb-grant-url"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

export type { LegacyProjectKey } from "@/lib/hcb-buffer-indexes"
export { legacyProjectKeys } from "@/lib/hcb-buffer-indexes"
export { bareGrantId } from "@/lib/hcb-grant-url"

/**
 * Buffer top-ups: money added by hand on HCB straight into an existing card grant, outside Half Life.
 *
 * A buffer top-up never blocks a card and never counts against a maker's entitlement, so nothing pays from it. It is recorded so the reconciler can tell that a grant's HCB amount is bigger than the amount it was issued for. Money Half Life sent itself (`HcbGrantTopUp`) is a payment and is left to that table.
 */

/** HCB's memo for a top-up into a grant. Withdrawals and returns use other memos and are not buffer top-ups. */
export const BUFFER_TOPUP_MEMO_PREFIX = "Topup of grant to "

/** HCB's memo for the disbursement that funded a grant, before any top-up or withdrawal. */
export const GRANT_ISSUE_MEMO_PREFIX = "Grant to "

/** HCB's memo for the balance going back to the organisation, after the grant was cancelled. */
export const GRANT_RETURN_MEMO_PREFIX = "Returning canceled grant to "

/**
 * When a grant's unspent balance went back to the organisation, or null when it did not.
 *
 * The money has left the card, so the card is finished either way. Who cancelled it is HCB's business; the site records that the grant was returned, and that the project has been paid once.
 */
export function grantReturnedAt(disbursements: readonly GrantDisbursement[]): string | null {
	const found = grantReturn(disbursements)
	return found !== null && !found.expired ? (found.disbursement.createdAt ?? null) : null
}

/** HCB's memo for the balance going back to the organisation, after the grant expired. Seen in the sync's report, never acted on. */
export const GRANT_EXPIRY_MEMO_PREFIX = "Returning expired grant to "

export interface GrantReturn {
	disbursement: GrantDisbursement
	/** True when the money came back because the grant expired, not because the maker handed it back. */
	expired: boolean
}

/** HCB's memo for a balance returned without a cancel, as an admin cancelling a grant before it was activated sees it. */
export const GRANT_FUNDS_RETURN_MEMO_PREFIX = "Return of funds from grant to "

/** HCB's memo for a balance returned from a grant that was already cancelled, as an admin withdrawal on a cancelled grant sees it. */
export const GRANT_FUNDS_RETURN_CANCELED_MEMO_PREFIX = "Return of funds from canceled grant to "

/** HCB's memo for someone moving part of a grant out, before any cancel. Whether it was money back or paid out depends on who requested it. */
export const GRANT_WITHDRAWAL_MEMO_PREFIX = "Withdrawal from grant to "

/**
 * HCB accounts that grants pay for parts, by id: a withdrawal they requested is spend, not money back.
 *
 * Printing Legion's account is a manager of YSWS - Half Life, so the team check alone would take the money paid to it back out of the maker's coins. Matched by id: a name is not something an account can be trusted to keep.
 */
export const FULFILMENT_PAYEE_USER_IDS: ReadonlySet<string> = new Set(["usr_RKt626g"])

/**
 * Whether a withdrawal took money back to the organisation, rather than paying it out. A member of the organisation's HCB team requests an admin takeback; a withdrawal by anyone else, such as a fulfilment payee, paid for parts.
 *
 * One HCB gives no requester for is not taken as money back, so it is never paid as coins.
 */
export function isAdminTakeback(disbursement: GrantDisbursement, teamUserIds: ReadonlySet<string>): boolean {
	const { senderId } = disbursement
	return senderId !== null && teamUserIds.has(senderId) && !FULFILMENT_PAYEE_USER_IDS.has(senderId)
}

/** The status a grant's row takes when the maker themselves handed the balance back. Only a maker's own return is paid. */
export const MAKER_RETURN_STATUS = "canceled by maker"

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

/** The status a grant's row takes when HCB cancelled it before its card was activated, so nothing was ever spent. */
export const PRE_ACTIVATION_STATUS = "canceled before activation"

/**
 * The status an activated grant's row takes when it was cancelled with nothing left on it. HCB only sends money back when there is a balance, so there is no disbursement to say who cancelled it. It cannot have been a conversion to a reimbursement, which needs a balance.
 */
export const EMPTY_CANCEL_STATUS = "canceled with nothing left"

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

/** A returned project card with a refund HCB has swept back, which is owed to the maker as a new card. */
export interface SweptRefund {
	cardRowId: string
	refundCents: number
	/** What the returned card spent once the refund is taken off, or null when the sync could not work it out. */
	spentCents: number | null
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
 * HCB's own system account. HCB sends a return under this account whenever a cancel names no user: a conversion to a
 * reimbursement, a card burned by its cardholder, and the weekly sweep of a cancelled grant's leftover balance. The same
 * account therefore cannot show that the maker asked for the return, so its returns are held. Matched by id: the name
 * "HCB" is not something an account can be trusted to keep.
 */
export const HCB_SYSTEM_USER_ID = "usr_ZBtVvG"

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

/** A canceled grant with no return disbursement. Carries no names or emails. */
export interface CanceledWithoutReturn {
	amountCents: number
	grantId: string
	memoKinds: string[]
}

/** One return HCB shows, for the sync's report. Carries no names or emails. */
export interface ReturnSeen {
	/** HCB's id for who requested the return, and the id of the grant's maker. Internal ids, no names or emails. */
	byId: ReturnedBy
	expired: boolean
	grantId: string
	grantStatus: string | null
	makerId: string | null
	returnedBy: ReturnedBy
	senderId: string | null
}

/** The identity of one HCB disbursement, so a re-run cannot record it twice. */
export function bufferTopUpKey(grantId: string, disbursement: GrantDisbursement, index = 0): string {
	const base = `${bareGrantId(grantId)}|${disbursement.createdAt ?? ""}|${disbursement.amountCents}|${disbursement.memo ?? ""}`
	// Without a time, the transaction id is the stable half of the identity; two rows with neither are
	// indistinguishable by content and used to collapse into one record, so the position keeps them apart.
	if (disbursement.createdAt !== null) return base
	return `${base}|${disbursement.transactionId ?? String(index)}`
}

export interface SitePayment {
	amountCents: number
	grantHashid: string
	/** The HCB transaction the payment landed as. A disbursement sharing it is definitely this payment. */
	transactionId?: string | null
}

/**
 * The disbursements on one grant that are buffer top-ups.
 *
 * A positive top-up that is one of Half Life's own payments is that payment, not a buffer top-up. The pairing is
 * one-to-one: a payment can explain one disbursement, and the rest stay buffer top-ups. Matching by transaction id
 * first is exact; the amount is only a fallback for a payment with no id recorded. Dropping every disbursement that
 * merely matched an amount hid a hand top-up of the same size, and treating a landed-but-unsent payment as a buffer
 * top-up inflated the grant's original amount.
 */
export function selectBufferTopUps(
	disbursements: readonly GrantDisbursement[],
	sitePayments: readonly SitePayment[],
	grantId: string,
): GrantDisbursement[] {
	const bare = bareGrantId(grantId)
	const payments = sitePayments.filter(payment => bareGrantId(payment.grantHashid) === bare)
	const candidates = disbursements.filter(
		d => d.amountCents > 0 && Boolean(d.memo?.startsWith(BUFFER_TOPUP_MEMO_PREFIX)),
	)

	const unmatched = [...candidates]
	const byTransaction = unmatched.filter(d => d.transactionId !== null && d.transactionId !== undefined)
	for (const disbursement of byTransaction) {
		const index = payments.findIndex(payment => payment.transactionId === disbursement.transactionId)
		if (index === -1) continue
		payments.splice(index, 1)
		unmatched.splice(unmatched.indexOf(disbursement), 1)
	}

	// What is left could still be a payment whose id the site never recorded. Pair by amount, one for one.
	for (const disbursement of unmatched.slice()) {
		const index = payments.findIndex(payment => payment.amountCents === disbursement.amountCents)
		if (index === -1) continue
		payments.splice(index, 1)
		unmatched.splice(unmatched.indexOf(disbursement), 1)
	}
	return unmatched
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

/**
 * One HCB grant that belongs to a legacy project. `returnedCents` is null while HCB still holds the balance, so the project
 * cannot be paid until every copy has come back. `returnSenderId` is who HCB recorded as sending the balance back.
 */
export interface LegacyCopy {
	/** HCB's amount for the grant: what it was issued for, plus every top-up, so spend is this less the returned balance. */
	grantAmountCents: number
	grantId: string
	hcbStatus: string | null
	returnedCents: number | null
	returnSenderId: string | null
	themeProjectId: string
}

/**
 * The project a grant was issued for: the only one with the same owner email and an export amount equal to the grant's
 * amount before top-ups. Null when no project fits or more than one does, because a guess would pay the wrong project.
 */
export function matchLegacyProject(
	grant: { email: string | null; originalCents: number },
	projects: readonly LegacyProjectKey[],
): string | null {
	if (grant.email === null) return null
	const email = grant.email.trim().toLowerCase()
	const matches = projects.filter(
		project => project.email.trim().toLowerCase() === email && project.amountsCents.includes(grant.originalCents),
	)
	return matches.length === 1 ? (matches[0]?.themeProjectId ?? null) : null
}

/**
 * Record that the maker handed a card back. The money has left the card, so the row is finished either way: it is no
 * longer live, and a returned card is never reissued by the system (both issue paths refuse a settled card).
 *
 * A card an admin cancelled is left alone, and false is returned: the sync reads its cards long before it writes, and a cancel in between is the settled answer.
 */
export async function markCardReturned(
	table: CardTable,
	id: string,
	returnedAt: string,
	hcbStatus: string | null,
	spentCents: number | null,
): Promise<boolean> {
	const error = "The maker returned this grant on HCB; its balance went back to the organisation"
	const update = {
		error,
		hcbStatus: hcbStatus ?? "returned",
		status: HcbGrantCardStatus.RETURNED,
	}
	if (table === "shop") {
		const marked = await db.orm.public.HcbShopGrantCard.where({ id })
			.where(row => row.status.neq(HcbGrantCardStatus.CANCELED))
			.updateAndCount(update)
		return marked === 1
	}
	const marked = await db.orm.public.HcbGrantCard.where({ id })
		.where(row => row.status.neq(HcbGrantCardStatus.CANCELED))
		.updateAndCount({
			...update,
			returnedAt: formatDbTimestamp(new Date(returnedAt)),
			...(spentCents === null ? {} : { spentCents }),
		})
	return marked === 1
}

/**
 * Whether HCB shows this grant's balance going back to the organisation, read straight off the grant rather than
 * from the last sync. Null when it did not. Throws when HCB's disbursements cannot be read, so the caller can tell
 * "not returned" from "could not check".
 */
export async function returnedAtForGrant(grantHashid: string): Promise<string | null> {
	const read = await listCardGrantDisbursements(grantHashid)
	if (read.kind === "unreadable")
		throw new HttpError("INTERNAL", `HCB's disbursements for grant ${bareGrantId(grantHashid)} could not be read`)
	return grantReturnedAt(read.rows)
}

/** What HCB shows going back from a grant: when, how much, and the status the site's own row should carry. */
export interface GrantReturnFacts {
	/** True when the balance came back because the grant expired, not because anyone handed it back. */
	expired: boolean
	/** The status to store on the site's card row, by the same rules the buffer sync uses. */
	hcbStatus: string | null
	returnedAt: string
	/** What went back to the organisation, in cents. */
	returnedCents: number
}

/**
 * How a grant came back, from disbursements already read: the disbursement that returned its balance, whether it was cancelled with nothing left to return, and the status the site stores for either.
 */
async function classifyReturn(
	grant: HcbCardGrantSummary,
	disbursements: readonly GrantDisbursement[],
): Promise<{ emptyCancel: boolean; found: GrantReturn | null; hcbStatus: string | null }> {
	// A grant cancelled before its card was activated never had a card, so nothing was spent. HCB returns its balance under its own memo, which a hand-back and a conversion never use.
	const beforeActivation = grant.status === "canceled" && grant.cardId === null ? fundsReturn(disbursements) : null
	const found: GrantReturn | null =
		grantReturn(disbursements)
		?? (beforeActivation === null ? null : { disbursement: beforeActivation, expired: false })
	// HCB makes no return transfer for a card cancelled with a zero balance, so only the balance shows that nothing is still held. An unreported balance is not zero.
	const emptyCancel =
		found === null
		&& grant.status === "canceled"
		&& grant.cardId !== null
		&& (await readCardGrantSpend(grant.id)).balanceCents === 0
	const hcbStatus = returnHcbStatus({
		emptyCancel,
		grantStatus: grant.status,
		makerRequested: found !== null && !found.expired && returnedByMaker(found.disbursement.senderId, grant.ownerId),
		preActivation: beforeActivation !== null && found?.disbursement === beforeActivation,
	})
	return { emptyCancel, found, hcbStatus }
}

/**
 * Read what went back from one grant, or null when nothing did. This is one HCB request per grant, so the caller
 * decides which grants are worth asking about.
 *
 * A grant issued from a CSV file has no card row of its own, and its return is the only evidence it was paid and
 * spent from. Throws when the disbursements cannot be read: a grant that may have paid must never be recorded as
 * one that did not.
 */
export async function readGrantReturn(grant: HcbCardGrantSummary): Promise<GrantReturnFacts | null> {
	const read = await listCardGrantDisbursements(grant.id)
	if (read.kind === "unreadable")
		throw new HttpError("INTERNAL", `HCB's disbursements for grant ${bareGrantId(grant.id)} could not be read`)
	const { emptyCancel, found, hcbStatus } = await classifyReturn(grant, read.rows)
	// HCB makes no return for an empty cancel, so it is dated to the read that saw it.
	if (emptyCancel) return { expired: false, hcbStatus, returnedAt: new Date().toISOString(), returnedCents: 0 }
	const returnedAt = found?.disbursement.createdAt ?? null
	if (found === null || returnedAt === null) return null
	return { expired: found.expired, hcbStatus, returnedAt, returnedCents: found.disbursement.amountCents }
}

/**
 * What HCB first gave a grant: the amount on its "Grant to …" disbursement, before any top-up or withdrawal. A
 * withdrawal lowers the grant's amount and a top-up raises it, so the list's figure can stop matching the CSV row the
 * grant was issued for. Null when the disbursement is not there, so nothing is guessed.
 *
 * One request per grant: the caller decides which grants are worth asking about.
 */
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

export async function readGrantIssuedCents(grant: HcbCardGrantSummary): Promise<number | null> {
	const read = await listCardGrantDisbursements(grant.id)
	if (read.kind === "unreadable")
		throw new HttpError("INTERNAL", `HCB's disbursements for grant ${bareGrantId(grant.id)} could not be read`)
	return issuedGrantCents(read.rows)
}

/**
 * What to do when HCB refuses to cancel a card grant. HCB's refusal does not say why, so the grant is read back: if its
 * disbursements show the maker already handed the balance back, the return is recorded and the caller is told that,
 * and the row stops being live. Any other refusal, or a grant that cannot be read back, is rethrown unchanged.
 */
export async function refuseCancelOrRecordReturn(
	error: unknown,
	table: CardTable,
	id: string,
	grantHashid: string,
): Promise<never> {
	let returnedAt: string | null
	try {
		returnedAt = await returnedAtForGrant(grantHashid)
	} catch {
		throw error
	}
	if (returnedAt === null) throw error
	await markCardReturned(table, id, returnedAt, null, null)
	throw new HttpError(
		"CONFLICT",
		"The maker already returned this grant on HCB, so it cannot be cancelled. It is now marked returned",
	)
}

/** A project card a live run would mark RETURNED, with the HCB status it would store. A dry run hands these to the coin pass as a preview. */
export interface PendingReturn {
	hcbStatus: string | null
	id: string
	spentCents: number | null
}

export interface BufferTopUpSyncResult {
	alreadyRecorded: number
	/** Canceled grants with no return disbursement at all. Only a dry run reports them. */
	canceledWithoutReturn: CanceledWithoutReturn[]
	dryRun: boolean
	/** How many grants HCB reports under each status, so the values a return can take can be read off a live run. */
	grantStatuses: { [_: string]: number }
	grantsScanned: number
	/** Every HCB grant with no card row that belongs to a legacy project, with its return. The coin pass pays a project once all of its copies are back. */
	legacyCopies: LegacyCopy[]
	/** The project cards a dry run would mark RETURNED, so the coin pass can preview what a live run pays. Empty on a live run, which writes them first. */
	pendingReturns: PendingReturn[]
	recorded: number
	/** Returned project cards whose refund has been swept back to the organisation. */
	refunds: SweptRefund[]
	/** Live project or shop card rows the sync marked RETURNED. */
	returnedMarked: number
	/** Every return HCB shows, with who asked for it. Only a dry run reports them, so a live run keeps its response small. */
	returnsSeen: ReturnSeen[]
	topUpsFound: number
}

interface FreshBufferTopUp {
	amountCents: number
	disbursementKey: string
	hcbCardGrantId: string
	hcbCreatedAt: string | null
	memo: string | null
}

/**
 * One grant's classification against the indexes: its return, its legacy-project copy, and its buffer top-ups not already recorded.
 *
 * Reads disbursements (throwing, so a half-read grant stops the run before anything is written) and marks each top-up key known as it goes, so a later grant cannot re-record it. The caller merges the pieces into its run totals.
 */
async function classifyGrant(
	grant: HcbCardGrantSummary,
	ctx: {
		known: Set<string>
		knownGrantIds: Set<string>
		legacyProjects: LegacyProjectKey[]
		liveCards: Map<string, LiveCardRef>
		sitePayments: readonly SitePayment[]
		teamUserIds: ReadonlySet<string>
	},
): Promise<{
	alreadyRecorded: number
	canceledWithoutReturn: CanceledWithoutReturn | null
	freshTopUps: FreshBufferTopUp[]
	legacyCopy: LegacyCopy | null
	refund: SweptRefund | null
	returnSeen: ReturnSeen | null
	returned: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	} | null
	topUpsFound: number
}> {
	const { known, knownGrantIds, legacyProjects, liveCards, sitePayments, teamUserIds } = ctx
	const read = await listCardGrantDisbursements(grant.id)
	if (read.kind === "unreadable")
		throw new HttpError(
			"INTERNAL",
			`HCB's disbursements for grant ${bareGrantId(grant.id)} could not be read, so nothing was synced`,
		)
	const { emptyCancel, found, hcbStatus } = await classifyReturn(grant, read.rows)
	const returnSeen: ReturnSeen | null = found?.disbursement.createdAt
		? {
				byId: returnedById(found.disbursement.senderId, grant.ownerId),
				expired: found.expired,
				grantId: bareGrantId(grant.id),
				grantStatus: grant.status,
				makerId: grant.ownerId,
				returnedBy: returnedBy(found.disbursement.senderEmail, grant.email),
				senderId: found.disbursement.senderId,
			}
		: null
	const canceledWithoutReturn: CanceledWithoutReturn | null =
		found === null && !emptyCancel && grant.status === "canceled"
			? {
					amountCents: grant.amountCents,
					grantId: bareGrantId(grant.id),
					memoKinds: [...new Set(read.rows.map(d => memoKind(d.memo)))],
				}
			: null
	// An empty cancel has no disbursement to date it, so it is dated to the run that saw it.
	let returnedAt = found !== null && !found.expired ? found.disbursement.createdAt : null
	if (emptyCancel) returnedAt = new Date().toISOString()
	const liveCardId = liveCards.get(bareGrantId(grant.id))
	const buffered = selectBufferTopUps(read.rows, sitePayments, grant.id)
	let legacyCopy: LegacyCopy | null = null
	// Every copy of a grant that belongs to a legacy project, whether HCB still holds its balance or not: a project is only
	// paid once all of its copies have come back, and its spend is the total across them.
	if (!knownGrantIds.has(bareGrantId(grant.id))) {
		const topUpCents =
			buffered.reduce((sum, d) => sum + d.amountCents, 0)
			+ sitePayments
				.filter(p => bareGrantId(p.grantHashid) === bareGrantId(grant.id))
				.reduce((sum, p) => sum + p.amountCents, 0)
		// A withdrawal lowers HCB's amount below the figure the export row was written for, so the net amount can miss a grant that paid.
		// The amount HCB first gave the grant is offered as well, from the disbursements already read, as the reconciler offers it.
		const netProjectId = matchLegacyProject(
			{ email: grant.email, originalCents: grant.amountCents - topUpCents },
			legacyProjects,
		)
		const issuedCents = issuedGrantCents(read.rows)
		const issuedProjectId =
			issuedCents === null
				? null
				: matchLegacyProject({ email: grant.email, originalCents: issuedCents }, legacyProjects)
		const themeProjectId = netProjectId ?? issuedProjectId
		if (themeProjectId !== null)
			legacyCopy = {
				grantAmountCents: grant.amountCents,
				grantId: bareGrantId(grant.id),
				hcbStatus,
				returnedCents: found ? found.disbursement.amountCents : emptyCancel ? 0 : null,
				returnSenderId: found?.disbursement.senderId ?? null,
				themeProjectId,
			}
	}
	let returnedEntry: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	} | null = null
	if (returnedAt !== null && liveCardId) {
		// Granted is read off HCB's own disbursements (see grantedCentsFromDisbursements): the row's amount may
		// already include a top-up, so the row plus every top-up would count it twice and take it out of the
		// maker's coins as spend. Only when HCB names no amount first given does the row amount plus the
		// recorded top-ups stand in, as it did before.
		// Spent is what that left once HCB sent money back, counting every return and withdrawal and not only the hand-back that marked the row returned.
		// A withdrawal an admin took back was never spent by the maker, so counting it as spend would take it out of their coins as well as out of the grant.
		// A returned row's spend is recomputed this way every run, so a card recorded before this measured it
		// from the disbursements is corrected. With no disbursement figure to read, a spend the row already has is kept.
		const siteTopUps = sitePayments.filter(p => bareGrantId(p.grantHashid) === bareGrantId(grant.id))
		const fromDisbursements = grantedCentsFromDisbursements(read.rows)
		const grantedCents =
			fromDisbursements
			?? (liveCardId.amountCents ?? 0)
				+ buffered.reduce((sum, d) => sum + d.amountCents, 0)
				+ siteTopUps.reduce((sum, p) => sum + p.amountCents, 0)
		const computedCents = spentFromReturn(grantedCents, moneyBackCents(read.rows, teamUserIds))
		let spentCents: number | null = null
		if (liveCardId.table === "project" && liveCardId.amountCents !== null)
			spentCents = fromDisbursements === null ? (liveCardId.spentCents ?? computedCents) : computedCents
		returnedEntry = { hcbStatus, id: liveCardId.id, returnedAt, spentCents, table: liveCardId.table }
	}
	const refundCents =
		returnedEntry?.table === "project" && hcbStatus === MAKER_RETURN_STATUS ? refundSweptCents(read.rows) : 0
	const refund: SweptRefund | null =
		returnedEntry !== null && refundCents > 0
			? { cardRowId: returnedEntry.id, refundCents, spentCents: returnedEntry.spentCents }
			: null
	const freshTopUps: FreshBufferTopUp[] = []
	let alreadyRecorded = 0
	for (const [index, disbursement] of buffered.entries()) {
		const key = bufferTopUpKey(grant.id, disbursement, index)
		if (known.has(key)) {
			alreadyRecorded++
			continue
		}
		known.add(key)
		freshTopUps.push({
			amountCents: disbursement.amountCents,
			disbursementKey: key,
			hcbCardGrantId: bareGrantId(grant.id),
			hcbCreatedAt: disbursement.createdAt,
			memo: disbursement.memo,
		})
	}
	return {
		alreadyRecorded,
		canceledWithoutReturn,
		freshTopUps,
		legacyCopy,
		refund,
		returned: returnedEntry,
		returnSeen,
		topUpsFound: buffered.length,
	}
}

/**
 * Read every card grant's disbursements from HCB and record any buffer top-up not already stored.
 *
 * Fails closed: an unreadable grant stops the run before anything is written, so a half-read list can never make a top-up look absent.
 */
export async function syncBufferTopUps(input: { dryRun: boolean }): Promise<BufferTopUpSyncResult> {
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		throw new HttpError("INTERNAL", "HCB's card grant list could not be read, so nothing was synced")

	// Half Life's own top-ups, into project cards and into prize cards. Anything else on a grant is a buffer top-up.
	const sitePayments = [
		...(await db.orm.public.HcbGrantTopUp.where(topUp => topUp.sentAt.isNotNull())
			.select("amountCents", "grantHashid", "transactionId")
			.all()),
		...(await db.orm.public.HcbShopGrantTopUp.where(topUp => topUp.sentAt.isNotNull())
			.select("amountCents", "grantHashid", "transactionId")
			.all()),
	]
	const known = new Set(
		(await db.orm.public.HcbBufferTopUp.where({}).select("disbursementKey").all()).map(row => row.disbursementKey),
	)

	const fresh: FreshBufferTopUp[] = []
	const { knownGrantIds, legacyProjects, liveCards } = await loadCardIndexes()
	// Who is on the organisation's team decides whether a withdrawal is an admin takeback or a payment for parts.
	const teamUserIds = await listOrganizationUserIds()
	const legacyCopies: LegacyCopy[] = []

	let topUpsFound = 0
	let alreadyRecorded = 0
	const returned: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	}[] = []
	const grantStatuses: { [_: string]: number } = {}
	const returnsSeen: ReturnSeen[] = []
	const refunds: SweptRefund[] = []
	const canceledWithoutReturn: CanceledWithoutReturn[] = []
	for (const grant of list.rows) {
		const statusKey = grant.status ?? "unreported"
		grantStatuses[statusKey] = (grantStatuses[statusKey] ?? 0) + 1
		const classified = await classifyGrant(grant, {
			known,
			knownGrantIds,
			legacyProjects,
			liveCards,
			sitePayments,
			teamUserIds,
		})
		topUpsFound += classified.topUpsFound
		alreadyRecorded += classified.alreadyRecorded
		fresh.push(...classified.freshTopUps)
		if (classified.returnSeen) returnsSeen.push(classified.returnSeen)
		if (classified.canceledWithoutReturn) canceledWithoutReturn.push(classified.canceledWithoutReturn)
		if (classified.legacyCopy) legacyCopies.push(classified.legacyCopy)
		if (classified.returned) returned.push(classified.returned)
		if (classified.refund) refunds.push(classified.refund)
	}

	let returnedMarked = 0
	if (!input.dryRun)
		for (const card of returned)
			if (await markCardReturned(card.table, card.id, card.returnedAt, card.hcbStatus, card.spentCents))
				returnedMarked += 1

	if (!input.dryRun && fresh.length > 0)
		await db.orm.public.HcbBufferTopUp.createAll(
			fresh.map(row => ({
				amountCents: row.amountCents,
				disbursementKey: row.disbursementKey,
				hcbCardGrantId: row.hcbCardGrantId,
				hcbCreatedAt: row.hcbCreatedAt === null ? null : formatDbTimestamp(new Date(row.hcbCreatedAt)),
				memo: row.memo,
			})),
		)

	return {
		alreadyRecorded,
		canceledWithoutReturn: input.dryRun ? canceledWithoutReturn : [],
		dryRun: input.dryRun,
		grantStatuses,
		grantsScanned: list.rows.length,
		legacyCopies,
		pendingReturns: input.dryRun
			? returned
					.filter(r => r.table === "project")
					.map(r => ({ hcbStatus: r.hcbStatus, id: r.id, spentCents: r.spentCents }))
			: [],
		recorded: input.dryRun ? 0 : fresh.length,
		refunds,
		returnedMarked,
		returnsSeen: input.dryRun ? returnsSeen : [],
		topUpsFound,
	}
}

/** Recorded buffer top-up cents per HCB grant, keyed by the bare hashid. The reconciler adds these back to a grant's amount before matching it to a CSV row. */
export async function bufferTopUpCentsByGrant(): Promise<Map<string, number>> {
	const totals = new Map<string, number>()
	for (const row of await db.orm.public.HcbBufferTopUp.where({}).select("amountCents", "hcbCardGrantId").all())
		totals.set(row.hcbCardGrantId, (totals.get(row.hcbCardGrantId) ?? 0) + row.amountCents)
	return totals
}
