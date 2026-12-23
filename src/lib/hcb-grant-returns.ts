import "server-only"
import { HcbGrantCardStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import {
	type GrantDisbursement,
	type HcbCardGrantSummary,
	listCardGrantDisbursements,
	readCardGrantSpend,
} from "@/lib/hcb"
import type { CardTable } from "@/lib/hcb-buffer-indexes"
import {
	fundsReturn,
	type GrantReturn,
	grantReturn,
	grantReturnedAt,
	issuedGrantCents,
	returnedByMaker,
	returnHcbStatus,
} from "@/lib/hcb-disbursements"
import { bareGrantId } from "@/lib/hcb-grant-url"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

/** Reads how one grant came back from HCB, and records it on the site's card row. The rules are in `lib/hcb-disbursements`. */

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
export async function classifyReturn(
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
