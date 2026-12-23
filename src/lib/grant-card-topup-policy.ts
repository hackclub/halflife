/**
 * The pure rules for an admin topping up a maker's grant card by hand.
 *
 * The card's entitlement is its tier's grant, so a top-up that stays within that grant is the org's money the card was already owed, usually because the BOM priced below the cap at issue.
 * What the project's cancelled and returned cards already spent comes out of that same grant.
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

/** What a project's earlier cards spent between them, or null when one of them has no recorded spend. */
export function earlierCardSpendCents(spends: readonly (number | null)[]): number | null {
	let total = 0
	for (const spentCents of spends) {
		if (spentCents === null) return null
		total += spentCents
	}
	return total
}

/**
 * What a top-up of `amountCents` costs the maker, given what HCB has already granted the card, what the project's earlier cards spent, and the tier's grant.
 *
 * Earlier spend uses up the free limit, but never makes a top-up cost more than the money it adds.
 */
export function grantCardTopUpCharge({
	amountCents,
	earlierSpentCents,
	grantedCents,
	tierGrantUsd,
}: {
	amountCents: number
	earlierSpentCents: number
	grantedCents: number
	tierGrantUsd: number
}): GrantCardTopUpCharge {
	const limitCents = tierGrantUsd * 100
	const freeLimitCents = limitCents + GRANT_CARD_TOP_UP_MARGIN_CENTS
	const grantedAfterCents = grantedCents + amountCents
	const cardExcessCents = Math.max(0, grantedAfterCents - freeLimitCents)
	const projectExcessCents = Math.min(amountCents, grantedAfterCents + earlierSpentCents - freeLimitCents)
	const excessCents = Math.max(cardExcessCents, projectExcessCents)
	return {
		chargedCoins: Math.ceil(excessCents / 100),
		excessCents,
		freeLimitCents,
		grantedAfterCents,
		limitCents,
	}
}

/** A card a project-level top-up can apply to. */
export interface ProjectCardChosen {
	id: string
}

/** Why no card was chosen, with the project's issued cards so the caller can name one. */
export interface ProjectCardRefused {
	ids: readonly string[]
	reason: "none" | "unknown" | "unnamed"
}

/**
 * Which issued card a top-up on a project applies to.
 *
 * A named card has to be one of the project's issued cards. Without a name the project must have exactly one, so a top-up never lands on a card the caller did not pick.
 */
export function chooseProjectCard(
	issuedIds: readonly string[],
	named: string | undefined,
): ProjectCardChosen | ProjectCardRefused {
	if (named !== undefined) return issuedIds.includes(named) ? { id: named } : { ids: issuedIds, reason: "unknown" }
	const [only] = issuedIds
	if (issuedIds.length === 0) return { ids: issuedIds, reason: "none" }
	if (issuedIds.length === 1 && only !== undefined) return { id: only }
	return { ids: issuedIds, reason: "unnamed" }
}
