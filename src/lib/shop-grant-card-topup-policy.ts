import { HcbGrantCardStatus, ShopOrderStatus } from "@/lib/enums"
import { merchantIdsEqual } from "@/lib/grant-card-policy"

/**
 * The pure rules for topping prize cards up to the coins their orders spent.
 *
 * One coin is one dollar, so a card's target is the order's coins in cents. The top-up only ever adds money: a card already larger than its coins is left alone and listed, because HCB cannot take money back off a card. Kept out of the sweep so the rules can be tested without a database or an HCB connection.
 */

/** The cents a prize card should hold: the coins its order spent, at a dollar a coin. Null when the order spent nothing. */
export function shopCardTargetCents(totalCredits: number): number | null {
	const cents = Math.round(totalCredits * 100)
	return cents > 0 ? cents : null
}

/** How much more HCB must add to bring a card up to its target. Never negative. */
export const topUpShortfallCents = (targetCents: number, grantedCents: number): number =>
	Math.max(0, targetCents - grantedCents)

/** HCB words a grant's status differently across its lifecycle; any of these means the grant is no longer one we can pay into. */
export function isClosedGrantStatus(status: string): boolean {
	return /cancel|return|expire/i.test(status)
}

/** Whether two emails name the same account. HCB and the site differ only in case and stray spaces. */
export const sameEmail = (left: string, right: string): boolean =>
	left.trim().toLowerCase() === right.trim().toLowerCase()

/** What the buyer check decided before any money moves. `recordOwnerId` is the HCB id to store when the grant had none yet. */
export type BuyerOwnerVerdict = { ok: true; recordOwnerId: string | null } | { ok: false; reason: string }

/**
 * Whether HCB's grant still belongs to the buyer.
 *
 * HCB's owner id is the primary signal, since it stays the same when an email changes. The email the grant is addressed to is checked every time as a second signal, and must match the buyer. Once a grant has a stored id, the current id must equal it. A grant with no stored id yet is accepted on the email alone, and the id HCB reports is recorded, so any later change of owner is caught.
 */
export function buyerOwnerVerdict(input: {
	addresseeEmail: string | null
	buyerEmail: string
	ownerId: string | null
	storedOwnerId: string | null
}): BuyerOwnerVerdict {
	if (input.addresseeEmail === null || !sameEmail(input.addresseeEmail, input.buyerEmail))
		return { ok: false, reason: "HCB does not name the buyer as this grant's owner, so nothing was sent" }
	if (input.storedOwnerId === null) return { ok: true, recordOwnerId: input.ownerId }
	if (input.ownerId !== input.storedOwnerId)
		return {
			ok: false,
			reason: "HCB's owner for this grant is no longer the account it was issued to, so nothing was sent",
		}
	return { ok: true, recordOwnerId: null }
}

export interface ShopTopUpCandidate {
	/** The buyer's email as the card was issued to it. */
	cardEmail: string
	cardStatus: HcbGrantCardStatus
	/** The owner's email HCB reports for the grant, or null when HCB did not say. */
	grantEmail: string | null
	/** What HCB says the card has been granted in total, including every top-up, in cents. */
	grantedCents: number
	/** HCB's status for the grant, or null when HCB did not say. */
	grantStatus: string | null
	/** The merchant lock HCB reports on the card, or null when HCB did not say. */
	hcbMerchantLock: readonly string[] | null
	/** The item's current merchant allowlist. The card's lock must match it. */
	itemMerchantIds: readonly string[]
	/** Set when an admin released this card from the item's list. Such a card is never topped up. */
	merchantLockReleased: boolean
	orderStatus: ShopOrderStatus
	/** Why the buyer's account may not be paid, or null when it may. */
	payoutBlock: string | null
	/** The coins the order spent, in cents, or null when there is no amount. */
	targetCents: number | null
	verified: boolean
}

/**
 * Why a card is left alone by the top-up, or null when it should be topped up.
 *
 * The checks run in the order an admin would read them: the card first, then the account, then the money. A card whose lock does not match the item is held back rather than topped up, so extra money is never added to a card that may spend at the wrong merchants.
 */
export function shopTopUpSkipReason(candidate: ShopTopUpCandidate): string | null {
	if (candidate.cardStatus !== HcbGrantCardStatus.ISSUED) return "The card is not issued"
	if (candidate.orderStatus !== ShopOrderStatus.FULFILLED) return "The order is not fulfilled"
	if (candidate.grantStatus === null) return "HCB did not report the grant's status"
	if (isClosedGrantStatus(candidate.grantStatus)) return `HCB shows the grant as ${candidate.grantStatus}`
	if (candidate.grantEmail === null) return "HCB did not report the grant's owner"
	if (!sameEmail(candidate.grantEmail, candidate.cardEmail)) return "HCB reports a different owner for the grant"
	if (candidate.payoutBlock) return candidate.payoutBlock
	if (!candidate.verified) return "The buyer's identity is not verified"
	if (candidate.targetCents === null) return "The order has no coin amount"
	if (candidate.itemMerchantIds.length === 0)
		return "The item has no merchant list, so extra money would be unrestricted"
	if (candidate.merchantLockReleased) return "An admin released this card's merchant lock, so it is not topped up"
	if (candidate.hcbMerchantLock === null) return "HCB did not report the card's merchant lock"
	if (!merchantIdsEqual(candidate.itemMerchantIds, candidate.hcbMerchantLock))
		return "The card's merchant lock differs from the item's list"
	if (candidate.targetCents <= candidate.grantedCents) return "Already at or above the coins spent"
	return null
}

export interface LockReleaseCandidate {
	cardEmail: string
	cardStatus: HcbGrantCardStatus
	grantEmail: string | null
	grantStatus: string | null
	/** Whether HCB returned a grant for this card at all. */
	hasGrant: boolean
	merchantLockReleased: boolean
}

/**
 * Why one card's merchant lock cannot be released, or null when it can.
 *
 * Only an issued card on an open grant, owned by its buyer, is released. A card already released is refused, so a second press cannot send another change to HCB.
 */
export function lockReleaseBlockReason(candidate: LockReleaseCandidate): string | null {
	if (candidate.merchantLockReleased) return "This card's merchant lock was already released"
	if (candidate.cardStatus !== HcbGrantCardStatus.ISSUED) return "Only an issued card's merchant lock can be released"
	if (!candidate.hasGrant) return "HCB has no grant for this card"
	if (candidate.grantStatus === null) return "HCB did not report the grant's status"
	if (isClosedGrantStatus(candidate.grantStatus)) return `HCB shows the grant as ${candidate.grantStatus}`
	if (candidate.grantEmail === null) return "HCB did not report the grant's owner"
	if (!sameEmail(candidate.grantEmail, candidate.cardEmail)) return "HCB reports a different owner for the grant"
	return null
}

export interface LockUpdateCandidate {
	cardEmail: string
	cardStatus: HcbGrantCardStatus
	grantEmail: string | null
	grantStatus: string | null
	/** The card's lock as HCB reports it, or null when HCB did not say. */
	hcbMerchantLock: readonly string[] | null
	/** The item's current merchant allowlist. */
	itemMerchantIds: readonly string[]
	/** Set when an admin released this one card. Its lock is left as it is, and the rest of the item still follows the list. */
	merchantLockReleased: boolean
}

/**
 * Whether a card's HCB lock should be replaced with its item's current list.
 *
 * Only an issued card on an open grant, whose owner HCB confirms, is touched. An item with no list is never pushed out, because that would leave every card on it unrestricted. A lock HCB did not report is left alone rather than overwritten blind. Restricting a card is never a payout, so a blocked buyer's card is still updated. A card an admin released from the list is left alone, so only that one card is exempt.
 */
export function lockUpdateDue(candidate: LockUpdateCandidate): boolean {
	if (candidate.merchantLockReleased) return false
	if (candidate.cardStatus !== HcbGrantCardStatus.ISSUED) return false
	if (candidate.grantStatus === null || isClosedGrantStatus(candidate.grantStatus)) return false
	if (candidate.grantEmail === null || !sameEmail(candidate.grantEmail, candidate.cardEmail)) return false
	if (candidate.itemMerchantIds.length === 0 || candidate.hcbMerchantLock === null) return false
	return !merchantIdsEqual(candidate.itemMerchantIds, candidate.hcbMerchantLock)
}

/** The coins a manual top-up of a prize card takes from its maker: a dollar a coin, rounded up, so any part of a dollar still costs a whole coin. */
export const prizeTopUpCoins = (amountCents: number): number => Math.ceil(amountCents / 100)
