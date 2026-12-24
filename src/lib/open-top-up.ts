import "server-only"
import type { PotAmount } from "@/lib/currency"
import type { AuditAction } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import type { JsonValue } from "@/lib/json"
import { formatUsd } from "@/lib/money"
import db, { type DbOrTx } from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

/**
 * Top-ups an admin started by hand whose outcome is not recorded yet.
 *
 * The row is written in the transaction that takes the maker's coins and deleted in the one that records what happened, so one that is left behind means the request was cut off between the two, or HCB could not say whether the money landed. HCB may or may not have the money then, and sending it again could charge the maker and fill the card twice, so the card takes no top-up and no cancel until an admin settles it (`open-top-up-settle`).
 */

/** What an unsettled top-up needs for its outcome to be recorded later. */
export interface TopUpAttempt {
	amountCents: number
	/** The audit row written once the top-up is known to have landed. */
	audit: { action: AuditAction; metadata: { [_: string]: JsonValue }; targetId: string; targetType: string }
	cardId: string
	/** What HCB had granted the card before it. */
	fromCents: number
}

/** Refuse to act on a card whose last top-up has no recorded outcome. Call it under the card's top-up lock, where a row can only be from a request that has ended. */
export async function assertNoOpenTopUp(cardId: string): Promise<void> {
	const open = await db.orm.public.GrantCardOpenTopUp.whereUnique({ cardId }).select("amountCents").first()
	if (!open) return
	throw new HttpError(
		"CONFLICT",
		`An earlier top-up of ${formatUsd(open.amountCents / 100)} on this card has no recorded outcome, so nothing was done. Check the grant on HCB, then say whether it landed on the maker's Grant cards tab`,
	)
}

/** Record that a top-up is about to be sent, with the coins it took. */
export async function openTopUp(
	tx: DbOrTx,
	attempt: TopUpAttempt,
	charge: { coins: number; makerId: string; projectId: string | null; refundNote: string },
	debited: readonly PotAmount[],
	adminId: string,
): Promise<void> {
	await tx.orm.public.GrantCardOpenTopUp.create({
		amountCents: attempt.amountCents,
		auditAction: attempt.audit.action,
		cardId: attempt.cardId,
		chargedCoins: charge.coins,
		debited: debited.map(({ amount, bucket }) => ({ amount, bucket })),
		fromCents: attempt.fromCents,
		metadata: attempt.audit.metadata,
		refundNote: charge.refundNote,
		startedAt: formatDbTimestamp(new Date()),
		startedById: adminId,
		targetId: attempt.audit.targetId,
		targetType: attempt.audit.targetType,
		themeProjectId: charge.projectId,
		userId: charge.makerId,
	})
}

/** Forget an open top-up, in the transaction that records its outcome. */
export async function closeTopUp(tx: DbOrTx, cardId: string): Promise<void> {
	await tx.orm.public.GrantCardOpenTopUp.where({ cardId }).deleteAndCount()
}
