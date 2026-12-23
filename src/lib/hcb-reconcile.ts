import { HttpError } from "@/lib/errors"
import { GRANT_CARD_PURPOSE, merchantIdsEqual, PRIZE_GRANT_CARD_PURPOSE } from "@/lib/grant-card-policy"
import { bareGrantId } from "@/lib/hcb-grant-url"
import { isRecord } from "@/lib/unknown"

/**
 * Whether a card grant whose create response was lost actually landed: the pure matching of HCB's grant list
 * against what an attempt sent. Split out of `lib/hcb` so the decision that can double-pay a maker is testable
 * without a token, a fetch, or the database.
 */

/** A card grant as the organisation list and the create response describe it. */
export interface HcbCardGrantSummary {
	/** The effective merchant allowlist, which also includes the organisation's setting. Null when HCB did not say. */
	allowedMerchants: string[] | null
	amountCents: number
	cardId: string | null
	createdAt: string | null
	email: string | null
	id: string
	/** The card's own merchant allowlist, before the organisation's setting. Null when HCB did not say. */
	merchantLock: string[] | null
	/** Whether the card works for one purchase only. Null when HCB did not say. */
	oneTimeUse: boolean | null
	/** HCB's id for the maker the grant was issued to. Null when HCB did not say. */
	ownerId: string | null
	purpose: string | null
	status: string | null
}

/** The organisation's grants as listed, or unreadable when the payload could not be read at all. */
export type HcbCardGrantList = { kind: "listed"; rows: HcbCardGrantSummary[] } | { kind: "unreadable" }

/** Allowance for clock skew between our attempt time and HCB's record. */
export const CARD_GRANT_SKEW_MS = 5 * 60_000

/** How long a create with no answer can still land at HCB. Until then, a list without the grant does not show that it failed. */
export const CREATE_SETTLE_MS = 5 * 60_000

/** Whether enough time has passed since an attempt for a missing grant to mean that it never landed. */
export const absenceIsSettled = (attemptedAt: Date, now = new Date()): boolean =>
	now.getTime() - attemptedAt.getTime() >= CREATE_SETTLE_MS

/** Whether HCB refused a request outright (a 4xx). A 5xx, a timeout or a network failure can still have moved the money. */
export function isHcbRefusal(err: unknown): boolean {
	if (!(err instanceof HttpError) || !isRecord(err.details)) return false
	const { hcbStatus } = err.details
	return typeof hcbStatus === "number" && hcbStatus >= 400 && hcbStatus < 500
}

export interface CardGrantExpectation {
	amountCents: number
	attemptedAt: Date
	email: string
	/**
	 * The merchant allowlist the attempt asked for. Omitted for project cards, which have no lock; an empty array
	 * still checks that HCB issued an unrestricted card rather than skipping the comparison.
	 */
	merchantIds?: readonly string[]
	/** What the create sent: now the constant, while it was still a marker or a link. */
	purpose: string
}

/** The prefixes a bare purpose may carry. Shop cards moved from the parts prefix to the prize prefix, so both have to reconcile. */
const BARE_PURPOSES = new Set([GRANT_CARD_PURPOSE, PRIZE_GRANT_CARD_PURPOSE])

/**
 * Whether a listed grant's purpose is the one an attempt sent.
 *
 * Everything now writes a purpose naming the project, so equality is the rule: two cards for the same maker at the
 * same tier are the same amount, and a purpose that only shares the prefix cannot tell them apart. Grants issued
 * while the purpose still carried a marker or a link are caught by their prefix instead, but only when the attempt
 * itself has no title to compare – a title-bearing expectation has to match exactly or the reconcile pairs it with
 * another project's grant and leaves this one unpaid.
 */
export function purposeMatches(listed: string | null, expected: string): boolean {
	if (listed === expected) return true
	if (!BARE_PURPOSES.has(expected)) return false
	if (typeof listed !== "string") return false
	if (listed.startsWith(expected)) return true
	// A shop row from before the prize prefix was stored falls back to the bare prize line; its card still says
	// `Half Life parts – …`. Matching the wider prefix here is what lets that row reconcile instead of retrying.
	return expected === PRIZE_GRANT_CARD_PURPOSE && listed.startsWith(GRANT_CARD_PURPOSE)
}

/**
 * Decide whether a card grant whose response was lost actually landed.
 *
 * A single matching grant at or after the attempt is evidence it did. Several in the window, a candidate with no usable timestamp, or a payload that could not be read at all is not something to guess about: an unnecessary retry creates a second card, and a skipped one leaves the maker unpaid.
 *
 * `excludeIds` holds every grant the site already recorded against another card or top-up. A grant in it was paid
 * for something else, so it can never confirm this attempt: matching one is how a lost response claimed the maker's
 * other card and left the row it belonged to stuck unpaid.
 */
export function reconcileCardGrantIssue(
	list: HcbCardGrantList,
	expected: CardGrantExpectation,
	excludeIds: ReadonlySet<string> = new Set(),
): { kind: "landed"; grantId: string } | { kind: "absent" } | { kind: "ambiguous" } {
	if (list.kind === "unreadable") return { kind: "ambiguous" }

	const excluded = excludeIds.size === 0 ? null : new Set([...excludeIds].map(bareGrantId))
	const rows = excluded === null ? list.rows : list.rows.filter(row => !excluded.has(bareGrantId(row.id)))

	const email = expected.email.trim().toLowerCase()
	// The amount, purpose and recipient identify the attempt; an attempt sent on an older purpose form still
	// reconciles, so a lost response on the deploy that switched cannot retry into a second card.
	// A row that carries both but no readable owner is not evidence the attempt was absent: HCB may not render
	// another account's email to this token. Retrying then pays twice.
	const sameProject = rows.filter(
		row => row.amountCents === expected.amountCents && purposeMatches(row.purpose, expected.purpose),
	)
	if (sameProject.length === 0) {
		// Without a purpose the row cannot be tied to this project. If HCB returned this amount and owner but
		// dropped the purpose, the link itself is unreadable, which is not the same answer as "nothing landed".
		const unmarked = rows.some(
			row => row.amountCents === expected.amountCents && row.email?.toLowerCase() === email && row.purpose === null,
		)
		return unmarked ? { kind: "ambiguous" } : { kind: "absent" }
	}
	const candidates = sameProject.filter(row => row.email?.toLowerCase() === email)
	// Same project and amount under an unreadable or different owner: a human has to look, never a retry.
	if (candidates.length === 0) return { kind: "ambiguous" }

	// A card with a different merchant lock is a different card. A lock HCB did not report could be either, so it
	// stays a question for a human rather than becoming an absent answer that invites a second card.
	const lockChecked =
		expected.merchantIds === undefined
			? candidates
			: candidates.filter(
					row => row.merchantLock === null || merchantIdsEqual(expected.merchantIds ?? [], row.merchantLock),
				)
	if (expected.merchantIds !== undefined && lockChecked.some(row => row.merchantLock === null))
		return { kind: "ambiguous" }
	if (lockChecked.length === 0) return { kind: "absent" }

	const dated: { at: number; id: string }[] = []
	for (const row of lockChecked) {
		const at = row.createdAt ? Date.parse(row.createdAt) : Number.NaN
		if (!Number.isFinite(at)) return { kind: "ambiguous" }
		dated.push({ at, id: row.id })
	}

	const after = expected.attemptedAt.getTime() - CARD_GRANT_SKEW_MS
	const inWindow = dated.filter(row => row.at >= after)
	if (inWindow.length === 1) return { grantId: inWindow[0]?.id ?? "", kind: "landed" }
	if (inWindow.length > 1) return { kind: "ambiguous" }
	return { kind: "absent" }
}
