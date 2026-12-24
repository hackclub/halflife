import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { lockUserCredit } from "@/lib/currency"
import { HcbGrantCardStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { grantCardPurpose } from "@/lib/grant-card-policy"
import {
	type GrantCardOutcome,
	markAmbiguous,
	markFailed,
	markIssued,
	reconcileAttemptAgainstList,
	refreshBatch,
	toOutcome,
} from "@/lib/grant-card-state"
import { returnCancelledTopUpCoins } from "@/lib/grant-return-topups"
import { absenceIsSettled, cancelCardGrant, listOrganizationCardGrants } from "@/lib/hcb"
import { readSpendBeforeCancel, rereadSpendAfterCancel } from "@/lib/hcb-cancel-spend"
import { refuseCancelOrRecordReturn } from "@/lib/hcb-grant-returns"
import { withCardTopUpLock } from "@/lib/locks"
import { assertNoOpenTopUp } from "@/lib/open-top-up"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/** Re-read an ambiguous attempt against HCB. A match is marked issued; no match makes it retryable. */
export async function reconcileGrantCard(
	id: string,
	admin: { email: string | null; id: string },
): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (
		row.status === HcbGrantCardStatus.ISSUED
		|| row.status === HcbGrantCardStatus.CANCELED
		|| row.status === HcbGrantCardStatus.RETURNED
	)
		return toOutcome(row, row.status, row.error, row.hcbCardGrantId)
	// A pending row may be in another request's hands right now; reconciling it could race the create and mark it failed
	// while HCB issues the grant. Only the two states the UI offers can be checked.
	if (row.status !== HcbGrantCardStatus.AMBIGUOUS && row.status !== HcbGrantCardStatus.FAILED)
		throw new HttpError("CONFLICT", "Only an ambiguous or failed grant can be checked against HCB")

	const attemptedAt = parseDbTimestamp(row.claimedAt ?? row.createdAt)
	// Taken before the list is read, which is the moment the list speaks for.
	const settled = absenceIsSettled(attemptedAt)
	const reconciled = await reconcileAttemptAgainstList(await listOrganizationCardGrants(), {
		amountCents: row.amountCents,
		attemptedAt,
		email: row.email,
		purpose: row.purpose ?? grantCardPurpose(),
	})
	if (reconciled.kind === "landed") {
		const { grant } = reconciled
		if (!grant) throw new HttpError("CONFLICT", "HCB named a grant Half Life could not read")
		const { ip, userAgent } = await requestInfo()
		await markIssued(
			{
				amountCents: row.amountCents,
				batchId: row.batchId,
				id: row.id,
				projectId: row.themeProjectId,
				purpose: row.purpose,
			},
			{ cardId: grant.cardId, id: grant.id, status: grant.status },
			admin,
			{ ip, userAgent },
		)
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.ISSUED, null, grant.id)
	}
	if (reconciled.kind === "absent" && !settled && row.status === HcbGrantCardStatus.AMBIGUOUS) {
		const reason = "HCB lists no matching grant yet, but the attempt can still land. Check again in a few minutes"
		await markAmbiguous(row.id, reason)
		return toOutcome(row, HcbGrantCardStatus.AMBIGUOUS, reason, null)
	}
	if (reconciled.kind === "absent") {
		await markFailed(row.id, "No matching grant landed. It is safe to retry")
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.FAILED, "No matching grant landed. It is safe to retry", null)
	}
	await markAmbiguous(row.id, "More than one matching grant, or HCB could not be read. Check HCB before retrying")
	await refreshBatch(row.batchId)
	return toOutcome(
		row,
		HcbGrantCardStatus.AMBIGUOUS,
		"More than one matching grant, or HCB could not be read. Check HCB before retrying",
		null,
	)
}

/** Cancel a live grant, record the refund of its remaining balance, and give the maker back the unspent coins they paid to top it up. */
export function cancelGrantCard(id: string, admin: { email: string | null; id: string }): Promise<GrantCardOutcome> {
	// Held against a top-up of the same card, whose coins could otherwise be taken after this has worked out what to give back.
	return withCardTopUpLock(id, () => cancelCard(id, admin))
}

async function cancelCard(id: string, admin: { email: string | null; id: string }): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (!row.hcbCardGrantId) throw new HttpError("CONFLICT", "This grant has no HCB id to cancel")
	if (row.status === HcbGrantCardStatus.CANCELED)
		return toOutcome(row, HcbGrantCardStatus.CANCELED, row.error, row.hcbCardGrantId)
	// A returned card is already settled: the maker gave the balance back. Writing CANCELED over it would drop the record of that return.
	if (row.status === HcbGrantCardStatus.RETURNED)
		throw new HttpError("CONFLICT", "The maker already returned this grant")
	await assertNoOpenTopUp(id)

	// Read the spend before cancelling: HCB returns the unspent balance to the org on cancel, so afterwards there is
	// no way to tell how much of the card was used. A number we cannot read means the project would be payable in
	// full again, so the cancellation is refused rather than recorded blind.
	//
	// It is written to the row before HCB is called, and a retry uses what is already there. HCB cannot be un-cancelled, so the pair cannot be made atomic; recording the figure first means a failure between the two leaves a cancelled card whose spend is still known, rather than one that has to be read from a card that is gone.
	const knownSpent = row.spentCents
	let spentCents = await readSpendBeforeCancel(knownSpent, row.hcbCardGrantId)
	if (spentCents === null)
		throw new HttpError(
			"CONFLICT",
			"HCB could not say what this card has spent, so cancelling it would make the project payable in full again. Try again once HCB answers.",
		)
	if (knownSpent === null) await db.orm.public.HcbGrantCard.where({ id }).updateFirst({ spentCents })

	try {
		await cancelCardGrant(row.hcbCardGrantId)
	} catch (err) {
		await refuseCancelOrRecordReturn(err, "project", id, row.hcbCardGrantId)
	}
	// Spend can land between the pre-read above and HCB executing the cancel, and the recorded figure is what
	// reissue netting trusts: re-read now that the card is cancelled and keep the larger figure, so that
	// in-between spend is not paid out a second time on the next card. An unreadable re-read keeps the pre-read
	// rather than failing a cancel that has already happened.
	spentCents = await rereadSpendAfterCancel(row.hcbCardGrantId, spentCents)
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await lockUserCredit(tx, row.userId)
		const cancelled = await tx.orm.public.HcbGrantCard.where({ id })
			.where(card => card.status.neq(HcbGrantCardStatus.CANCELED))
			.updateAndCount({
				canceledAt: formatDbTimestamp(new Date()),
				hcbStatus: "canceled",
				spentCents,
				status: HcbGrantCardStatus.CANCELED,
			})
		if (cancelled === 0) return
		const topUpCoinsReturned = row.themeProjectId
			? await returnCancelledTopUpCoins(tx, {
					actorId: admin.id,
					id,
					spentCents,
					themeProjectId: row.themeProjectId,
					userId: row.userId,
				})
			: 0
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_CANCEL_GRANT_CARD,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: {
				amountCents: row.amountCents,
				grantId: row.hcbCardGrantId,
				spentCents,
				...(topUpCoinsReturned > 0 ? { topUpCoinsReturned } : {}),
			},
			targetId: row.themeProjectId,
			targetType: "ThemeProject",
			userAgent,
		})
	})
	await refreshBatch(row.batchId)
	return toOutcome(row, HcbGrantCardStatus.CANCELED, null, row.hcbCardGrantId)
}
