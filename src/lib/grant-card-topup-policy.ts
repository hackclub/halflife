/**
 * The pure rules for an admin topping up a maker's grant card by hand.
 *
 * The card's entitlement is its tier's grant, so a top-up that stays within that grant is the org's money the card was already owed, usually because the BOM priced below the cap at issue.
 * A $3 margin over the tier is forgiven as well, because parts carts land a little over a round number and chasing three dollars of coins over them costs more goodwill than it is worth.
 * Past that, the maker is spending their own coins on parts money at a dollar a coin, charged only on the excess, rounded up to a whole coin.
 * Kept out of the send path so the rules can be tested without a database or an HCB connection.
 */

/** How far past its tier grant a card may be topped up before the maker's coins pay for the rest. */
export const GRANT_CARD_TOP_UP_MARGIN_CENTS = 300

export interface GrantCardTopUpCharge {
	/** Coins to take from the maker: the excess over the free limit, at a dollar a coin, rounded up. */
	chargedCoins: number
	/** Cents of the top-up past the free limit. Zero when the whole top-up is free. */
	excessCents: number
	/** The free limit: the tier grant plus the margin. */
	freeLimitCents: number
	/** What HCB will have granted once the top-up lands. */
	grantedAfterCents: number
	/** The tier's grant in cents. */
	limitCents: number
}

/** What a top-up of `amountCents` costs the maker, given what HCB has already granted the card and the tier's grant. */
export function grantCardTopUpCharge({
	amountCents,
	grantedCents,
	tierGrantUsd,
}: {
	amountCents: number
	grantedCents: number
	tierGrantUsd: number
}): GrantCardTopUpCharge {
	const limitCents = tierGrantUsd * 100
	const freeLimitCents = limitCents + GRANT_CARD_TOP_UP_MARGIN_CENTS
	const grantedAfterCents = grantedCents + amountCents
	const excessCents = Math.max(0, grantedAfterCents - freeLimitCents)
	return {
		chargedCoins: Math.ceil(excessCents / 100),
		excessCents,
		freeLimitCents,
		grantedAfterCents,
		limitCents,
	}
}
