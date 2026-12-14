import { grantCardCsv } from "@/lib/grant-card-csv"

/**
 * The HCB import file for new starter cards, kept pure so it can be pinned by tests.
 *
 * Only makers with no live card are in it. A maker who already holds a card is topped up by hand in HCB, not imported here. The HCB import reads the header by name and a renamed or re-quoted column fails the whole upload, so starter rows render through exactly the grant-card writer above – there is no second copy of the template to drift.
 */

export interface StarterCardRow {
	/** What is still to send, in cents. Always above zero: a card with nothing owed is not a row. */
	amountCents: number
	email: string
	projectId: string
	title: string
}

/** The import file for every new card. Each one is the parts + PCB grant, with the same purpose and wording as every other grant. */
export function starterCardCsv(rows: readonly StarterCardRow[], origin: string | null): string {
	return grantCardCsv(rows, origin)
}
