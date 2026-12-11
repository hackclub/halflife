import "server-only"
import { HcbGrantCardStatus } from "@/lib/enums"
import { bareGrantId } from "@/lib/hcb-grant-url"
import db from "@/lib/prisma8"

/**
 * The card indexes the buffer top-up sync classifies against: live rows by bare grant id, every grant a row already accounts for, and the legacy projects whose grants predate card tracking.
 *
 * Split out of `lib/hcb-buffer-topups` (which owns the disbursement reading and classification) so each file stays reviewable; the test imports `legacyProjectKeys` from there, which re-exports it.
 */

/** Card rows that still count as live on our side, so a return HCB shows can be matched to the row that paid it. */
// Returned rows stay in the scan so their HCB status is refreshed: a row returned before the status was stored has none.
const LIVE_CARD_STATUSES = [
	HcbGrantCardStatus.PENDING,
	HcbGrantCardStatus.ISSUED,
	HcbGrantCardStatus.AMBIGUOUS,
	HcbGrantCardStatus.RETURNED,
]

export type CardTable = "project" | "shop"

export interface LiveCardRef {
	/**
	 * The amount recorded on the row, which is what HCB was asked for when the row was written and for a planned
	 * grant already includes later top-ups. Only a fallback for spend (see grantedCentsFromDisbursements). Null for
	 * a shop card, which the coin pass never pays.
	 */
	amountCents: number | null
	id: string
	/** What the row already records as spent. Null until a return fixes it. */
	spentCents: number | null
	table: CardTable
}

/**
 * A Half Life project whose card was issued before cards were tracked: its owner, and every amount its CSV export rows were
 * written for (before top-ups). Live and superseded rows both count, because a project's export is rewritten when it is
 * regenerated, and an earlier copy of a grant can still be on HCB.
 */
export interface LegacyProjectKey {
	amountsCents: readonly number[]
	email: string
	themeProjectId: string
}

/**
 * The legacy projects: every project with no card row, keyed by its owner and export amounts. A project whose export rows
 * name more than one owner is left out, because the owner cannot be checked.
 */
export function legacyProjectKeys(
	rows: readonly { amountCents: number; email: string; themeProjectId: string }[],
	projectsWithCards: ReadonlySet<string>,
): LegacyProjectKey[] {
	const byProject = new Map<string, { amounts: Set<number>; emails: Set<string> }>()
	for (const row of rows) {
		if (projectsWithCards.has(row.themeProjectId)) continue
		const entry = byProject.get(row.themeProjectId) ?? { amounts: new Set<number>(), emails: new Set<string>() }
		entry.amounts.add(row.amountCents)
		entry.emails.add(row.email.trim().toLowerCase())
		byProject.set(row.themeProjectId, entry)
	}
	const keys: LegacyProjectKey[] = []
	for (const [themeProjectId, entry] of byProject) {
		const [email] = [...entry.emails]
		if (entry.emails.size !== 1 || email === undefined) continue
		keys.push({ amountsCents: [...entry.amounts], email, themeProjectId })
	}
	return keys
}

/**
 * The card indexes the classification below reads: live rows by bare grant id, every grant a row already accounts for, and the legacy projects whose grants predate card tracking.
 */
export async function loadCardIndexes(): Promise<{
	knownGrantIds: Set<string>
	legacyProjects: LegacyProjectKey[]
	liveCards: Map<string, LiveCardRef>
}> {
	// Every card row still counted as live, so a return found on HCB can be matched to the row that paid it. Project and
	// shop cards share one HCB grant space, so one map holds both, each marked with the table its row lives in.
	const liveCards = new Map<string, LiveCardRef>()
	for (const card of await db.orm.public.HcbGrantCard.where({})
		.where(row => row.status.in(LIVE_CARD_STATUSES))
		.select("amountCents", "hcbCardGrantId", "id", "spentCents")
		.all())
		if (card.hcbCardGrantId)
			liveCards.set(bareGrantId(card.hcbCardGrantId), {
				amountCents: card.amountCents,
				id: card.id,
				spentCents: card.spentCents,
				table: "project",
			})
	for (const card of await db.orm.public.HcbShopGrantCard.where({})
		.where(row => row.status.in(LIVE_CARD_STATUSES))
		.select("hcbCardGrantId", "id")
		.all())
		if (card.hcbCardGrantId)
			liveCards.set(bareGrantId(card.hcbCardGrantId), {
				amountCents: null,
				id: card.id,
				spentCents: null,
				table: "shop",
			})

	// Every grant HCB has that a card row already accounts for, in any status, so a grant is only matched to an export row when no row exists for it.
	const knownGrantIds = new Set<string>()
	for (const card of await db.orm.public.HcbGrantCard.where({}).select("hcbCardGrantId").all())
		if (card.hcbCardGrantId) knownGrantIds.add(bareGrantId(card.hcbCardGrantId))
	for (const card of await db.orm.public.HcbShopGrantCard.where({}).select("hcbCardGrantId").all())
		if (card.hcbCardGrantId) knownGrantIds.add(bareGrantId(card.hcbCardGrantId))
	// Grants issued before cards were tracked have no row, so their project is only in the export they were sent from. A project that already has a card row is left to that row.
	const projectsWithCards = new Set(
		(await db.orm.public.HcbGrantCard.where({}).select("themeProjectId").all()).map(row => row.themeProjectId),
	)
	const legacyProjects = legacyProjectKeys(
		await db.orm.public.HcbCardGrantExportRow.where({}).select("amountCents", "email", "themeProjectId").all(),
		projectsWithCards,
	)
	return { knownGrantIds, legacyProjects, liveCards }
}
