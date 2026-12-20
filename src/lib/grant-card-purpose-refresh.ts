import { GRANT_CARD_PURPOSE, grantCardProjectUrl } from "@/lib/grant-card-policy"

/**
 * Deciding whether an existing card grant's purpose can be brought up to the current wording.
 *
 * Pure, so the rule that decides whether an admin's own edit survives is testable without HCB or the database. The
 * purpose is the only card text HCB shows back on a grant (`instructions` is write-only on the v4 API), so this is
 * the one field whose "edited by an admin" state can be read rather than guessed.
 */

export interface PurposeRefreshInput {
	/** Every purpose Half Life has written for this project before, from `legacyGrantCardPurposes`. */
	legacy: ReadonlySet<string>
	/** The purpose HCB shows on the grant now, or null when HCB did not show one. */
	listed: string | null
	/** The purpose Half Life recorded on the card's row: what it last sent or confirmed. Null on rows from before that was recorded. */
	stored: string | null
	/** The purpose the card should carry now. */
	target: string
}

export type PurposeRefreshPlan =
	/** HCB already shows the current wording. `recordStored` is set when the row still holds an older value. */
	| { kind: "current"; recordStored: boolean }
	/** HCB shows a purpose Half Life wrote and nobody has changed, so it can be rewritten. */
	| { kind: "rewrite" }
	/** Left alone, with the reason an admin can read in the report. */
	| { kind: "skip"; reason: string }

/**
 * What to do with one card grant. An edit anyone made on HCB is a purpose that is neither the wording Half Life last
 * recorded nor, for an old row, one of its known old wordings, so it is skipped rather than overwritten.
 */
export function planPurposeRefresh(input: PurposeRefreshInput): PurposeRefreshPlan {
	if (input.listed === input.target) return { kind: "current", recordStored: input.stored !== input.target }
	if (input.listed === null) return { kind: "skip", reason: "HCB did not show a purpose" }
	// A row that recorded what it sent: HCB must still show exactly that, or someone has edited it since.
	if (input.stored !== null)
		return input.listed === input.stored ? { kind: "rewrite" } : { kind: "skip", reason: "Purpose was edited on HCB" }
	// A row from before the purpose was recorded: only a wording Half Life used for this project can be recognised.
	if (input.legacy.has(input.listed)) return { kind: "rewrite" }
	return { kind: "skip", reason: "Purpose is not a wording Half Life used for this project" }
}

/**
 * Every purpose Half Life has written for a project's card grant. Each is a shape the purpose has actually had: the
 * internal `HL:` marker that stood in when no origin was configured, the maker's project link, and the bare line. The current wording (`grantCardPurpose(title)`) is not listed here; it is the target, not a legacy.
 */
export function legacyGrantCardPurposes(projectId: string, origin: string | null): ReadonlySet<string> {
	const legacy = new Set([GRANT_CARD_PURPOSE, `${GRANT_CARD_PURPOSE} – HL:${projectId}`])
	const url = grantCardProjectUrl(projectId, origin)
	if (url) legacy.add(`${GRANT_CARD_PURPOSE} – ${url}`)
	return legacy
}
