import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { HttpError, messageOf } from "@/lib/errors"
import { isHcbConfigured, listOrganizationCardGrants, updateCardGrantMerchantLock } from "@/lib/hcb"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"
import { assertNotOwn } from "@/lib/own-work"
import db from "@/lib/prisma8"
import { lockReleaseBlockReason } from "@/lib/shop-grant-card-topup-policy"

interface Admin {
	email: string | null
	id: string
}

/**
 * Release one prize card from its item's merchant list, so it can spend anywhere.
 *
 * Only this card is exempt. The item's list and every other card on it are left as they are. The card is flagged before HCB is changed, so an hourly run that starts in between reads the flag and leaves the card alone. If HCB does not clear the lock, the flag is taken off again, so the card goes back to following its item.
 */
export async function releaseShopGrantCardLock(id: string, admin: Admin): Promise<{ cardId: string }> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")
	const card = await db.orm.public.HcbShopGrantCard.whereUnique({ id })
		.select("email", "grantCardMerchantIds", "hcbCardGrantId", "merchantLockReleased", "shopOrderId", "status")
		.first()
	if (!card) throw new HttpError("NOT_FOUND", "Card grant not found")
	const order = await db.orm.public.ShopOrder.whereUnique({ id: card.shopOrderId }).select("userId").firstOrThrow()
	assertNotOwn(order.userId, admin.id, "You cannot release the merchant lock on your own card")

	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		throw new HttpError("INTERNAL", "HCB's card grant list could not be read, so nothing was changed")
	const hcbId = card.hcbCardGrantId ? bareGrantId(card.hcbCardGrantId) : null
	const grant = hcbId === null ? undefined : list.rows.find(row => bareGrantId(row.id) === hcbId)
	const reason = lockReleaseBlockReason({
		cardEmail: card.email,
		cardStatus: card.status,
		grantEmail: grant?.email ?? null,
		grantStatus: grant?.status ?? null,
		hasGrant: grant !== undefined,
		merchantLockReleased: card.merchantLockReleased,
	})
	if (reason || !grant || hcbId === null) throw new HttpError("CONFLICT", reason ?? "HCB has no grant for this card")

	const fromLock = [...(grant.merchantLock ?? [])]
	await db.orm.public.HcbShopGrantCard.where({ id }).updateFirst({
		grantCardMerchantIds: [],
		merchantLockReleased: true,
	})

	try {
		const answered = await updateCardGrantMerchantLock(fullGrantId(hcbId), [])
		if (answered.merchantLock !== null && answered.merchantLock.length > 0) {
			await restoreLock(id, card.grantCardMerchantIds)
			throw new HttpError("CONFLICT", "HCB answered with a lock still on the card, so it was not released")
		}
	} catch (err) {
		if (err instanceof HttpError && err.code === "CONFLICT") throw err
		// A lost response may still have cleared the lock. Restoring the flag hands the card back to its item's list, which is the normal state and is set again on the next run.
		await restoreLock(id, card.grantCardMerchantIds)
		throw new HttpError(
			"CONFLICT",
			`HCB did not release the lock, so the card still follows its item: ${messageOf(err)}`,
		)
	}

	const { ip, userAgent } = await requestInfo()
	// HCB has changed the lock already, so a record that cannot be written is logged in full rather than failing the request.
	try {
		await db.transaction(async tx => {
			await logAuditTx(tx, {
				action: AuditAction.ADMIN_UPDATE_GRANT_CARD_LOCK,
				actorEmail: admin.email,
				actorId: admin.id,
				ip,
				metadata: {
					cardId: id,
					fromLock,
					grantId: fullGrantId(hcbId),
					orderId: card.shopOrderId,
					released: true,
					toLock: [],
				},
				targetId: card.shopOrderId,
				targetType: "ShopOrder",
				userAgent,
			})
		})
	} catch (err) {
		console.error(
			`[shop-grant-card-lock] lock released on HCB but not recorded ${JSON.stringify({ error: messageOf(err), id })}`,
		)
	}
	return { cardId: id }
}

async function restoreLock(id: string, merchantIds: readonly string[]): Promise<void> {
	await db.orm.public.HcbShopGrantCard.where({ id }).updateFirst({
		grantCardMerchantIds: [...merchantIds],
		merchantLockReleased: false,
	})
}
