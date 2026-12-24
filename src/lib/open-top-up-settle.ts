import "server-only"
import { z } from "zod"
import { logAuditTx, requestInfo } from "@/lib/audit"
import { CoinBucket } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { ABANDONED_CARD_ATTEMPT_MS } from "@/lib/grant-card-state"
import { giveCoinsBack } from "@/lib/grant-card-topup"
import { withCardTopUpLock } from "@/lib/locks"
import { closeTopUp } from "@/lib/open-top-up"
import { assertNotOwn } from "@/lib/own-work"
import db from "@/lib/prisma8"
import { parseDbTimestamp } from "@/lib/time"
import { isRecordObject } from "@/lib/unknown"

const debitedSchema = z.array(z.object({ amount: z.number().int(), bucket: z.enum(CoinBucket) }))

/**
 * Record what became of an interrupted top-up, on the word of an admin who has checked the grant on HCB, and free its card.
 *
 * Landed writes the audit row the request never reached, which is what later gives unspent top-up coins back. Not landed returns the coins to the pots they came from. That answer waits ten minutes, because HCB can still finish a top-up after the request that sent it has died.
 */
export function settleOpenTopUp(
	cardId: string,
	landed: boolean,
	admin: { email: string | null; id: string },
): Promise<{ landed: boolean; refundedCoins: number }> {
	// Held so a top-up still being sent cannot be settled from under itself.
	return withCardTopUpLock(cardId, async () => {
		const open = await db.orm.public.GrantCardOpenTopUp.whereUnique({ cardId }).first()
		if (!open) throw new HttpError("NOT_FOUND", "This card has no interrupted top-up")
		assertNotOwn(open.userId, admin.id, "You cannot settle a top-up of your own grant card")
		if (!landed && Date.now() - parseDbTimestamp(open.startedAt).getTime() < ABANDONED_CARD_ATTEMPT_MS)
			throw new HttpError(
				"CONFLICT",
				"This top-up is less than ten minutes old, so it could still land. Check HCB again later",
			)

		const debited = debitedSchema.parse(open.debited)
		const metadata = isRecordObject(open.metadata) ? open.metadata : {}
		const { ip, userAgent } = await requestInfo()
		await db.transaction(async tx => {
			if (!landed)
				await giveCoinsBack(
					tx,
					{ makerId: open.userId, projectId: open.themeProjectId, refundNote: open.refundNote },
					admin,
					debited,
				)
			await closeTopUp(tx, cardId)
			await logAuditTx(tx, {
				action: open.auditAction,
				actorEmail: admin.email,
				actorId: admin.id,
				ip,
				// The coins and amounts of a top-up that did not land go under other names, because the coin returns count every row that has the usual ones.
				metadata: landed
					? {
							...metadata,
							landed: true,
							note: "The request was interrupted, and an admin confirmed on HCB that this top-up landed",
							startedById: open.startedById,
						}
					: {
							cardId,
							landed: false,
							note: "The request was interrupted, and an admin confirmed on HCB that this top-up did not land",
							notSentCents: open.amountCents,
							refundedCoins: open.chargedCoins,
							startedById: open.startedById,
						},
				targetId: open.targetId,
				targetType: open.targetType,
				userAgent,
			})
		})
		return { landed, refundedCoins: landed ? 0 : open.chargedCoins }
	})
}
