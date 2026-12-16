import "server-only"
import { recordIdsFromSyncEvents } from "@/lib/airtable/sync"
import { readUnifiedSubmitted } from "@/lib/airtable/ysws"
import { HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus } from "@/lib/enums"
import { type FundingState, fundingState } from "@/lib/funding-state"
import { grantReturnCapUsd } from "@/lib/grant-card-policy"
import { grantReturnCoins } from "@/lib/grant-return-coins"
import db from "@/lib/prisma8"
import { parseNullableTimestamp } from "@/lib/time"

interface DesignMoney {
	designStatus: PhaseStatus
	grantUsd: number | null
	id: string
}

/**
 * The funding stage of each project whose design is approved with a grant to wait on. A project with none is left out of the map, so the caller shows nothing for it rather than a stage it never reaches.
 *
 * Two reads back it: the design's grant cards, where an issued or returned card means funded, and the design's Airtable row, checked against the unified database the way the grant preview checks it. One batch each, however many projects are asked about, and an unreadable Airtable leaves the unfunded projects unlabelled rather than queued.
 */
export async function designFundingStates(projects: readonly DesignMoney[]): Promise<Map<string, FundingState>> {
	const states = new Map<string, FundingState>()
	const candidates = projects.filter(p => p.designStatus === PhaseStatus.approved && (p.grantUsd ?? 0) > 0)
	if (candidates.length === 0) return states
	const ids = candidates.map(p => p.id)

	const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN })
		.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.RETURNED]))
		.where(card => card.themeProjectId.in([...ids]))
		.select("themeProjectId")
		.all()
	const issued = new Set(cards.map(card => card.themeProjectId))

	const events = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.where(entry => entry.targetId.in([...ids]))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const recordIds = recordIdsFromSyncEvents(events)
	const recordIdOf = (id: string) => recordIds.get(`${id}:${Phase.DESIGN}`)
	const unified = await readUnifiedSubmitted(ids.map(recordIdOf).filter((id): id is string => Boolean(id)))

	for (const id of ids) {
		const recordId = recordIdOf(id)
		// A design that never reached Airtable is not in the unified database, so it is queued rather than unknown.
		const inUnified = unified === null ? null : recordId ? unified.has(recordId) : false
		const state = fundingState({ cardIssued: issued.has(id), inUnified })
		if (state) states.set(id, state)
	}
	return states
}

/** What the funding stage's one line needs beyond the stage itself: the card's amount and date, a live export batch, and what a returned card comes back as. */
export interface DesignFundingDetail {
	amountCents: number | null
	exportPending: boolean
	issuedAt: number | null
	/** Coins a returned card's unspent part comes back as, when more than a whole coin is owed back. Null otherwise. */
	returnCoins: number | null
	/** Whether those return coins have landed (a grant-return ledger row stands for the project). */
	returnPaid: boolean
	unknown: boolean
}

/**
 * The detail behind one approved design's funding stage, for its project page.
 *
 * The card read is the same candidates `designFundingStates` stages (approved design with a grant; newest funded card wins, as there can be a returned one behind an issued top-up). Export-pending is a live CSV row with no funded card. Return coins are measured at the same cap and spend the payout itself reads (`grantReturnCapUsd`/`grantReturnCoins`), and paid is a ledger row's existence rather than the card's status, which is what the hourly return sync writes when it pays. `unknown` is the stage that could not be read at all (see `fundingState`), passed in from the caller's own staging read so the two reads cannot disagree.
 */
export async function designFundingDetail(
	project: { designStatus: PhaseStatus; grantUsd: number | null; id: string; tier: number | null },
	designFunding: FundingState | null,
): Promise<DesignFundingDetail> {
	const wantsFunding = project.designStatus === PhaseStatus.approved && (project.grantUsd ?? 0) > 0
	const card = wantsFunding
		? await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: project.id })
				.where(grantCard => grantCard.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.RETURNED]))
				.orderBy(grantCard => grantCard.createdAt.desc())
				.select("amountCents", "issuedAt", "spentCents", "status")
				.first()
		: null
	const exportRow =
		wantsFunding && !card
			? await db.orm.public.HcbCardGrantExportRow.where({ themeProjectId: project.id })
					.where(row => row.supersededAt.isNull())
					.select("id")
					.first()
			: null
	const returnCapUsd =
		card?.status === HcbGrantCardStatus.RETURNED ? grantReturnCapUsd(project.grantUsd, project.tier) : null
	const owed =
		card !== null && card !== undefined && returnCapUsd !== null && card.spentCents !== null
			? grantReturnCoins(returnCapUsd, card.spentCents)
			: null
	const returnEntry =
		owed !== null && owed > 0
			? await db.orm.public.LedgerEntry.where({ kind: LedgerKind.GRANT_RETURN_COINS, themeProjectId: project.id })
					.select("id")
					.first()
			: null
	return {
		amountCents: card?.amountCents ?? null,
		exportPending: exportRow !== null,
		issuedAt: card ? (parseNullableTimestamp(card.issuedAt)?.getTime() ?? null) : null,
		returnCoins: owed !== null && owed > 0 ? owed : null,
		returnPaid: returnEntry !== null && returnEntry !== undefined,
		unknown: wantsFunding && designFunding === null && !card,
	}
}
