import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { getBalances } from "@/lib/currency"
import { HcbGrantCardStatus } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { type CoinCharge, debitCoins, refundCoins, sendGrantCardTopUp } from "@/lib/grant-card-topup"
import { isIdentityVerified } from "@/lib/hca-profile"
import { type CardGrantOwnership, readCardGrantOwnership, readCardGrantSpend, verifiesGrantOwner } from "@/lib/hcb"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"
import { withCardTopUpLock } from "@/lib/locks"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import db from "@/lib/prisma8"
import { prizeTopUpNote } from "@/lib/prize-top-up-coins"
import { buyerOwnerVerdict, prizeTopUpCoins } from "@/lib/shop-grant-card-topup-policy"

/**
 * Top up a prize card by hand: a card an order bought with coins, which HCB holds for the buyer.
 *
 * Unlike a design card, nothing here is free: every dollar sent is paid for by the maker at a coin a dollar, rounded up, whatever the card already holds. The card is named by its own id or by the number of the order it was issued for, so a caller never needs the HCB grant id. The coins, the send and its read back are the design top-up's (`grant-card-topup`), and the audit row says which order it was for.
 *
 * The buyer is checked the way the sweep checks them before it pays: not blocked, identity verified, and HCB still naming them as the owner. Nothing is sent to a card HCB no longer ties to its buyer.
 */

export interface PrizeCardTarget {
	/** The prize card's id. Give this or `orderNumber`. */
	cardId?: string
	/** The number of the order the prize card was issued for. Give this or `cardId`. */
	orderNumber?: number
}

export interface PrizeCardTopUpPreview {
	amountCents: number
	cardId: string
	/** The coins taken from the maker: one a dollar, rounded up. */
	chargedCoins: number
	grantedAfterCents: number
	grantedCents: number
	orderNumber: number
	/** The maker's whole coin balance, which the charge is taken from. */
	spendableCoins: number
}

export interface PrizeCardTopUpOutcome extends PrizeCardTopUpPreview {
	transactionId: string | null
}

interface PrizePlan extends PrizeCardTopUpPreview {
	buyerEmail: string
	grantHashid: string
	makerId: string
	orderId: string
	ownerVerified: boolean
	/** The HCB owner id to store on the card before sending, when it has none yet. */
	recordOwnerId: string | null
}

interface Admin {
	email: string | null
	id: string
}

/** The prize card a caller names: by its id, or by the order it was issued for. */
async function namedPrizeCard(target: PrizeCardTarget) {
	if (target.cardId !== undefined) {
		const card = await db.orm.public.HcbShopGrantCard.whereUnique({ id: target.cardId }).first()
		if (!card) throw new HttpError("NOT_FOUND", "Prize card not found")
		return card
	}
	if (target.orderNumber === undefined)
		throw new HttpError("VALIDATION_FAILED", "Name the prize card with cardId or orderNumber")
	const order = await db.orm.public.ShopOrder.where({ orderNumber: target.orderNumber }).select("id").first()
	if (!order) throw new HttpError("NOT_FOUND", `There is no order #${target.orderNumber}`)
	const card = await db.orm.public.HcbShopGrantCard.where({
		shopOrderId: order.id,
		status: HcbGrantCardStatus.ISSUED,
	}).first()
	if (!card) throw new HttpError("NOT_FOUND", `Order #${target.orderNumber} has no issued prize card`)
	return card
}

/** Read the card, its buyer and HCB fresh, and say what a top-up of `amountCents` would cost. Nothing is written and no money moves. */
async function loadPrizePlan(target: PrizeCardTarget, amountCents: number): Promise<PrizePlan> {
	const card = await namedPrizeCard(target)
	if (card.status !== HcbGrantCardStatus.ISSUED)
		throw new HttpError("CONFLICT", "Only an issued prize card can be topped up")
	if (!card.hcbCardGrantId) throw new HttpError("CONFLICT", "This prize card has no HCB id to top up")

	const order = await db.orm.public.ShopOrder.whereUnique({ id: card.shopOrderId })
		.select("orderNumber", "userId")
		.firstOrThrow()
	const user = await db.orm.public.User.whereUnique({ id: order.userId })
		.select("bannedAt", "fraudFlagged", "id", "suspendedUntil")
		.firstOrThrow()
	const block = payoutBlockReason(user)
	if (block) throw new HttpError("CONFLICT", `${block}, so nothing was sent`)
	if (!(await isIdentityVerified(order.userId)))
		throw new HttpError("CONFLICT", "The buyer's identity is not verified, so nothing was sent")

	const grantHashid = bareGrantId(card.hcbCardGrantId)
	const ownerVerified = verifiesGrantOwner()
	let recordOwnerId: string | null = null
	if (ownerVerified) {
		let ownership: CardGrantOwnership
		try {
			ownership = await readCardGrantOwnership(fullGrantId(grantHashid))
		} catch (err) {
			throw new HttpError("CONFLICT", `HCB could not name the owner before paying: ${messageOf(err)}`)
		}
		const verdict = buyerOwnerVerdict({
			addresseeEmail: ownership.addresseeEmail,
			buyerEmail: card.email,
			ownerId: ownership.ownerId,
			storedOwnerId: card.hcbOwnerId,
		})
		if (!verdict.ok) throw new HttpError("CONFLICT", verdict.reason)
		;({ recordOwnerId } = verdict)
	}

	let grantedCents: number | null
	try {
		grantedCents = (await readCardGrantSpend(fullGrantId(grantHashid))).amountCents
	} catch (err) {
		throw new HttpError("CONFLICT", `HCB could not say what this grant holds, so nothing was sent: ${messageOf(err)}`)
	}
	if (grantedCents === null)
		throw new HttpError("CONFLICT", "HCB could not say what this grant holds, so nothing was sent")

	const balances = await getBalances(db, order.userId)
	return {
		amountCents,
		buyerEmail: card.email,
		cardId: card.id,
		chargedCoins: prizeTopUpCoins(amountCents),
		grantedAfterCents: grantedCents + amountCents,
		grantedCents,
		grantHashid,
		makerId: order.userId,
		orderId: card.shopOrderId,
		orderNumber: order.orderNumber,
		ownerVerified,
		recordOwnerId,
		spendableCoins: balances.total,
	}
}

function toPreview(plan: PrizePlan): PrizeCardTopUpPreview {
	return {
		amountCents: plan.amountCents,
		cardId: plan.cardId,
		chargedCoins: plan.chargedCoins,
		grantedAfterCents: plan.grantedAfterCents,
		grantedCents: plan.grantedCents,
		orderNumber: plan.orderNumber,
		spendableCoins: plan.spendableCoins,
	}
}

/** What topping a prize card up would cost, read fresh from HCB. Nothing is written and no money moves. */
export async function previewPrizeCardTopUp(
	target: PrizeCardTarget,
	amountCents: number,
): Promise<PrizeCardTopUpPreview> {
	return toPreview(await loadPrizePlan(target, amountCents))
}

/** The coins a prize top-up takes, and how a refund of them is noted. The ledger row is left unlinked to the order (see `CoinCharge`), so the note names it. */
function prizeCharge(plan: PrizePlan): CoinCharge {
	const usd = formatUsd(plan.amountCents / 100)
	return {
		coins: plan.chargedCoins,
		makerId: plan.makerId,
		note: `Prize card top-up of ${usd} ${prizeTopUpNote(plan.orderNumber)}`,
		projectId: null,
		refundNote: `Refund: the prize card top-up of ${usd} ${prizeTopUpNote(plan.orderNumber)} did not land on HCB`,
		shortfall: balance =>
			`This top-up costs ${plan.chargedCoins} coins, and the maker has ${balance}. Top up less, or not at all`,
	}
}

/** The audit row for a prize top-up that landed, or whose landing could not be read back. Written after HCB has answered. */
async function recordPrizeTopUp(
	plan: PrizePlan,
	admin: Admin,
	sent: { landed: boolean; note: string | null; transactionId: string | null },
): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	await db.transaction(tx =>
		logAuditTx(tx, {
			action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: {
				amountCents: plan.amountCents,
				cardId: plan.cardId,
				chargedCoins: plan.chargedCoins,
				fromCents: plan.grantedCents,
				grantedAfterCents: plan.grantedAfterCents,
				grantId: plan.grantHashid,
				landed: sent.landed,
				note: sent.note,
				orderNumber: plan.orderNumber,
				ownerVerified: plan.ownerVerified,
				scheduled: false,
				transactionId: sent.transactionId,
			},
			targetId: plan.orderId,
			targetType: "ShopOrder",
			userAgent,
		}),
	)
}

/**
 * Top one prize card up by `amountCents`, charging the maker a coin a dollar (rounded up) before anything is sent.
 *
 * The plan is read fresh from HCB, the coins are taken before sending, and they are refunded only when the read back shows HCB definitely did not land the money.
 */
export async function topUpPrizeCard(
	target: PrizeCardTarget,
	amountCents: number,
	admin: Admin,
): Promise<PrizeCardTopUpOutcome> {
	const { id } = await namedPrizeCard(target)
	return withCardTopUpLock(id, () => sendTopUp(target, amountCents, admin))
}

async function sendTopUp(target: PrizeCardTarget, amountCents: number, admin: Admin): Promise<PrizeCardTopUpOutcome> {
	const plan = await loadPrizePlan(target, amountCents)
	if (plan.recordOwnerId !== null)
		await db.orm.public.HcbShopGrantCard.where({ id: plan.cardId }).updateFirst({ hcbOwnerId: plan.recordOwnerId })
	const debited = await debitCoins(prizeCharge(plan), admin)

	const sent = await sendGrantCardTopUp({
		amountCents,
		cardEmail: plan.buyerEmail,
		grantedAfterCents: plan.grantedAfterCents,
		grantedCents: plan.grantedCents,
		grantHashid: plan.grantHashid,
	})
	if (!sent.landed) {
		if (sent.landed === false) {
			await refundCoins(prizeCharge(plan), admin, debited)
			throw new HttpError("INTERNAL", sent.error)
		}
		await recordPrizeTopUp(plan, admin, { landed: false, note: sent.note, transactionId: null })
		throw new HttpError("CONFLICT", sent.error)
	}

	await recordPrizeTopUp(plan, admin, sent)
	return { ...toPreview(plan), transactionId: sent.transactionId }
}
