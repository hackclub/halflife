import { isRecord } from "@/lib/unknown"

/** One top-up of a prize card, as its audit row recorded it: sent by hand for coins, or by the sweep for none. */
export interface PrizeTopUp {
	amountCents: number
	cardId: string
	/** The coins the buyer paid. Zero for the sweep's own top-ups. */
	chargedCoins: number
	/** What HCB had granted the card before it. */
	fromCents: number
	/** False when HCB could not say whether it landed. */
	landed: boolean
}

/** How the note of an unconfirmed top-up starts. Rows written before `landed` was recorded are told apart by it. */
const UNCONFIRMED_NOTE = "HCB could not confirm"

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** Read one audit row, or null when it is not a single top-up: the sweep's run summaries share the action. */
export function prizeTopUpFrom(metadata: unknown): PrizeTopUp | null {
	if (!isRecord(metadata)) return null
	const { amountCents, cardId, chargedCoins, fromCents, landed, note } = metadata
	if (typeof cardId !== "string" || typeof amountCents !== "number" || typeof fromCents !== "number") return null
	return {
		amountCents,
		cardId,
		chargedCoins: typeof chargedCoins === "number" ? chargedCoins : 0,
		fromCents,
		landed: typeof landed === "boolean" ? landed : !(typeof note === "string" && note.startsWith(UNCONFIRMED_NOTE)),
	}
}

/** The cents buyers' own coins put on a card. An unconfirmed top-up is not counted. */
export const coinPaidCents = (topUps: readonly PrizeTopUp[]): number =>
	sum(topUps.filter(topUp => topUp.landed && topUp.chargedCoins > 0).map(topUp => topUp.amountCents))

/**
 * The coins the card's landed top-ups took, which is the most that can go back.
 *
 * Every landed top-up's coins go back. An unconfirmed one's go back only when HCB's granted amount is exactly what the card held at first plus every top-up, which shows it landed.
 */
export function returnablePrizeTopUpCoins(topUps: readonly PrizeTopUp[], grantedCents: number | null): number {
	const [first] = topUps
	if (!first) return 0
	const allLanded = grantedCents === first.fromCents + sum(topUps.map(topUp => topUp.amountCents))
	return sum(topUps.filter(topUp => topUp.landed || allLanded).map(topUp => topUp.chargedCoins))
}

/**
 * How many of those coins go back: one for each whole dollar left on the card, the same rule as a parts card. What a card was given is only needed once something was spent, and without it nothing is guessed.
 */
export function unspentPrizeTopUpCoins(returnable: number, grantedCents: number | null, spentCents: number): number {
	if (spentCents === 0) return returnable
	if (grantedCents === null) return 0
	return Math.max(0, Math.min(returnable, Math.floor((grantedCents - spentCents) / 100)))
}
