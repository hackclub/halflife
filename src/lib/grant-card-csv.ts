import { csvRow } from "@/lib/csv"
import { GRANT_CARD_INVITE_MESSAGE, grantCardInstructions, grantCardPurpose } from "@/lib/grant-card-policy"

/**
 * The `card_grants_template.csv` rows Half Life writes for the organisation's bulk import, one row per grant.
 *
 * Kept pure so the template can be pinned by tests: the column order and the field quoting have to survive any
 * refactor, because HCB's importer reads the header by name and a renamed or re-quoted column fails the whole
 * upload.
 */
export interface GrantCardCsvRow {
	amountCents: number
	email: string
	projectId: string
	title: string
}

/** The import template's header, in the order it is written. */
export const GRANT_CARD_CSV_HEADER = [
	"email",
	"amount_cents",
	"purpose",
	"instructions",
	"one_time_use",
	"pre_authorization_required",
	"invite_message",
	"merchant_lock",
	"category_lock",
	"keyword_lock",
	"banned_merchants",
	"banned_categories",
]

/**
 * Render the import file for prepared rows.
 *
 * The organisation's template pre-fills from Cash, one grant per line. Cards are reusable (`one_time_use` and
 * `pre_authorization_required` stay false), so there are no locks or banned lists: the line is one grant, called
 * with the same words the v4 create would send. Fields go through the shared `csvRow`: a project title with a
 * comma lands in `instructions`, so quoting is not a nice-to-have – an unquoted comma would shift every column
 * after it and HCB would read the wrong amount.
 */
export function grantCardCsv(rows: readonly GrantCardCsvRow[], origin: string | null): string {
	const lines = [GRANT_CARD_CSV_HEADER.join(",")]
	for (const row of rows) {
		const fields = [
			row.email,
			row.amountCents,
			grantCardPurpose(row.title),
			grantCardInstructions(row.title, row.projectId, origin),
			"false",
			"false",
			GRANT_CARD_INVITE_MESSAGE,
			"",
			"",
			"",
			"",
			"",
		]
		lines.push(csvRow(fields))
	}
	return `${lines.join("\n")}\n`
}
