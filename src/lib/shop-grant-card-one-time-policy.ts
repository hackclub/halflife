import { formatUsd } from "@/lib/money"
import { isClosedGrantStatus, sameEmail } from "@/lib/shop-grant-card-topup-policy"

/**
 * Which live shop cards the one-time backfill may turn one-time.
 *
 * A reusable card can be spent again after the buyer has used it, and a top-up can land on it later. So a card is flipped only when nothing has been spent from it, it is still open and the buyer's, and it already holds the coins its order spent. Anything short of that stays reusable: the top-up sweep finishes it, and a later run of the backfill picks it up.
 */

export interface OneTimeCandidate {
	/** HCB's balance on the grant now, in cents; null when HCB did not say. */
	balanceCents: number | null
	/** The buyer's email as the card was issued to it. */
	cardEmail: string
	/** The owner's email HCB names on the grant, or null when it did not. */
	grantEmail: string | null
	/** HCB's granted amount in cents, including every top-up. */
	grantedCents: number
	/** HCB's status for the grant, or null when it did not say. */
	grantStatus: string | null
	/** Whether the grant has a card yet. A grant the buyer has not activated cannot have been spent from. */
	hasCard: boolean
	/** What the card has spent, in cents; null when HCB did not say. */
	spentCents: number | null
	/** The coins the order spent, in cents; null when the order has none. */
	targetCents: number | null
}

export type OneTimeDecision = { flip: true } | { flip: false; reason: string }

const skip = (reason: string): OneTimeDecision => ({ flip: false, reason })

export function oneTimeDecision(candidate: OneTimeCandidate): OneTimeDecision {
	if (candidate.targetCents === null) return skip("The order has no coin value")
	if (candidate.grantStatus === null) return skip("HCB did not report the grant's status")
	if (isClosedGrantStatus(candidate.grantStatus)) return skip(`HCB shows the grant as ${candidate.grantStatus}`)
	if (candidate.grantEmail === null) return skip("HCB did not report the grant's owner")
	if (!sameEmail(candidate.grantEmail, candidate.cardEmail)) return skip("HCB reports a different owner for the grant")
	if (candidate.balanceCents === null) return skip("HCB did not report the grant's balance")
	if (candidate.balanceCents <= 0) return skip("The grant has no balance left")

	const spent = candidate.hasCard ? candidate.spentCents : 0
	if (spent === null) return skip("HCB did not say what the card has spent")
	if (spent > 0) return skip("The card has already been spent from, so it stays reusable")

	const shortfall = candidate.targetCents - candidate.grantedCents
	if (shortfall > 0) return skip(`Short ${formatUsd(shortfall / 100)} of the coins spent. The top-up has to land first`)
	return { flip: true }
}
