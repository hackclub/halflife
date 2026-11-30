import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { getAirtableConfig } from "@/lib/airtable/client"
import { recordIdsFromSyncEvents } from "@/lib/airtable/sync"
import { readUnifiedSubmitted } from "@/lib/airtable/ysws"
import { starterProjectsFor } from "@/lib/config/onboarding"
import { displayName } from "@/lib/display-name"
import { HcbGrantCardStatus, PayoutSource, Phase, PhaseStatus, Theme } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import {
	grantCardAmountCents,
	grantCardCapUsd,
	grantCardFingerprint,
	remainingAfterCancelledCards,
} from "@/lib/grant-card-policy"
import { isHcbConfigured, readOrganizationBalanceCents } from "@/lib/hcb"
import { payoutBlockReason } from "@/lib/moderation"
import db, { type DbOrTx } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { readStarterFundingGiven } from "@/lib/starter-funding-sheet"

export interface GrantCardProjectRow {
	amountCents: number
	bomLineCount: number
	email: string
	grantUsd: number | null
	ownerId: string
	ownerName: string
	projectId: string
	theme: Theme
	title: string
	/** Whether the project is one of Week 1's starters, whose Funding given the wave checks before paying. */
	weekOneStarter: boolean
}

export type GrantExclusionTone = "danger" | "info" | "muted" | "warning"

export interface GrantCardExclusion {
	/** The owner's account, so the list can link to their admin pages. Null for a project with no owner at all. */
	ownerId: string | null
	ownerName: string
	projectId: string
	reason: string
	title: string
	/**
	 * How the reason reads in the list: something to fix, something already settled, something waiting on the pipeline, or something merely waiting on the maker.
	 */
	tone: GrantExclusionTone
}

export interface GrantCardPreview {
	balanceCents: number | null
	balanceError: string | null
	canIssue: boolean
	configured: boolean
	eligible: GrantCardProjectRow[]
	excluded: GrantCardExclusion[]
	fingerprint: string
	payoutSource: PayoutSource
	totalCents: number
}

interface PreviewBuilder {
	eligible: GrantCardProjectRow[]
	excluded: GrantCardExclusion[]
	fingerprint: string
	totalCents: number
}

/** Whether a project is one of Week 1's starters. Those are capped at the parts + PCB target, not their tier grant. */
export const isWeekOneStarter = (starterProjectId: string | null): boolean =>
	starterProjectId !== null && starterProjectsFor(Theme.PCB).some(starter => starter.id === starterProjectId)

/**
 * The one project query behind both the preview and the batch snapshot.
 *
 * It is deliberately the same function for both: a preview that priced one set and a create that paid another would be the bug this fingerprint exists to stop.
 *
 * `ownWrites` holds the `Funding given` this request has just written for Week 1 starters, keyed by design row, so the recheck does not reject the starters it is about to pay.
 */
export async function buildPreview(
	client: DbOrTx,
	ownWrites: ReadonlyMap<string, number> = new Map(),
): Promise<PreviewBuilder> {
	const rows = await client.orm.public.ThemeProject.where({
		deletedAt: null,
		designStatus: PhaseStatus.approved,
	})
		.select(
			"bomTaxShippingUsd",
			"designStatus",
			"grantUsd",
			"id",
			"starterProjectId",
			"theme",
			"tier",
			"title",
			"userId",
		)
		.include("bomItems", items => items.select("quantity", "unitCostUsd"))
		.include("user", user =>
			user.select(
				"bannedAt",
				"displayName",
				"email",
				"fraudFlagged",
				"id",
				"name",
				"suspendedUntil",
				"verificationStatus",
			),
		)
		.include("hcbGrantCards", cards =>
			cards
				.select("id", "spentCents", "status")
				.where({ phase: Phase.DESIGN })
				.where(card => card.supersededAt.isNull()),
		)
		// A top-up counts as paid once HCB has answered, even if the audit write that marks it sent then failed: the transaction id is recorded on that path too, and a card issued over a payment that did land is money twice over.
		.include("hcbGrantTopUps", topUps =>
			topUps
				.select("id")
				.where({ phase: Phase.DESIGN })
				.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull())),
		)
		.include("hcbCardGrantExports", exports => exports.select("id").where(export_ => export_.supersededAt.isNull()))
		.all()

	const eligible: GrantCardProjectRow[] = []
	const excluded: GrantCardExclusion[] = []
	for (const row of rows) {
		if (!row.user) {
			excluded.push({
				ownerId: null,
				ownerName: "Unknown owner",
				projectId: row.id,
				reason: "Project has no owner",
				title: row.title,
				tone: "danger",
			})
			continue
		}
		const ownerName = displayName(row.user) ?? row.user.name ?? row.user.email
		const liveCard = row.hcbGrantCards.some(
			card =>
				card.status === HcbGrantCardStatus.PENDING
				|| card.status === HcbGrantCardStatus.ISSUED
				|| card.status === HcbGrantCardStatus.AMBIGUOUS,
		)
		// A card the maker handed back was still paid to them once, and the money went back to the organisation. It is not a live card, so it never reissues on its own.
		const returnedCard = row.hcbGrantCards.some(card => card.status === HcbGrantCardStatus.RETURNED)
		// The flag, the ban and the suspension in one answer, so this list and the issue loop cannot disagree about who is paid. A fraud flag on its own is what this list used to check.
		const payoutBlock = payoutBlockReason(row.user)
		let exclusion: { reason: string; tone: GrantExclusionTone } | null = null
		if (!row.grantUsd) exclusion = { reason: "No approved grant", tone: "danger" }
		else if (payoutBlock) exclusion = { reason: payoutBlock, tone: "danger" }
		else if (row.user.verificationStatus !== "verified")
			exclusion = { reason: "Identity is not verified", tone: "danger" }
		else if (row.hcbGrantTopUps.length > 0) exclusion = { reason: "Already paid by HCB top-up", tone: "muted" }
		else if (returnedCard)
			exclusion = { reason: "Already paid: the maker returned an earlier card grant", tone: "muted" }
		else if (row.hcbCardGrantExports.length > 0) exclusion = { reason: "Already in an HCB CSV import", tone: "muted" }
		else if (liveCard) exclusion = { reason: "Card grant already issued or awaiting reconciliation", tone: "muted" }
		if (exclusion) {
			excluded.push({
				ownerId: row.user.id,
				ownerName,
				projectId: row.id,
				reason: exclusion.reason,
				title: row.title,
				tone: exclusion.tone,
			})
			continue
		}

		const capUsd = grantCardCapUsd(row.grantUsd, row.tier, isWeekOneStarter(row.starterProjectId))
		if (capUsd === null) {
			excluded.push({
				ownerId: row.user.id,
				ownerName,
				projectId: row.id,
				reason: "No tier to cap the grant at",
				title: row.title,
				tone: "danger",
			})
			continue
		}
		const fullCents = grantCardAmountCents(row.bomItems, row.bomTaxShippingUsd, capUsd)
		if (fullCents <= 0) {
			excluded.push({
				ownerId: row.user.id,
				ownerName,
				projectId: row.id,
				reason: "BOM is empty or totals zero",
				title: row.title,
				tone: "warning",
			})
			continue
		}
		// A cancelled card returned only its unspent balance, so what it spent is not funded again. An unknown
		// spend pays nothing until it is checked, rather than paying the full amount twice.
		const cancelled = row.hcbGrantCards.filter(card => card.status === HcbGrantCardStatus.CANCELED)
		const amountCents = remainingAfterCancelledCards(fullCents, cancelled)
		if (amountCents <= 0) {
			const known = cancelled.every(card => card.spentCents !== null)
			excluded.push({
				ownerId: row.user.id,
				ownerName,
				projectId: row.id,
				reason: known
					? "Already spent from an earlier card that was cancelled"
					: "An earlier card was cancelled and its remaining balance is unknown",
				title: row.title,
				tone: "muted",
			})
			continue
		}

		eligible.push({
			amountCents,
			bomLineCount: row.bomItems.length,
			email: row.user.email,
			grantUsd: row.grantUsd,
			ownerId: row.user.id,
			ownerName,
			projectId: row.id,
			theme: row.theme,
			title: row.title,
			weekOneStarter: isWeekOneStarter(row.starterProjectId),
		})
	}

	const gated = await applyUnifiedGate(client, eligible, excluded, ownWrites)

	return {
		eligible: gated.eligible.toSorted(
			(a, b) => a.ownerName.localeCompare(b.ownerName) || a.title.localeCompare(b.title),
		),
		excluded: gated.excluded.toSorted(
			(a, b) => a.ownerName.localeCompare(b.ownerName) || a.title.localeCompare(b.title),
		),
		fingerprint: grantCardFingerprint(
			gated.eligible.map(row => ({ amountCents: row.amountCents, email: row.email, projectId: row.projectId })),
		),
		totalCents: gated.eligible.reduce((total, row) => total + row.amountCents, 0),
	}
}

/**
 * Keep only the rows in the unified database.
 *
 * A project reaches the unified base through the pipeline, and the only evidence here is `Automation - First
 * Submitted At` on the design's YSWS row (see `readUnifiedSubmitted`). This runs after the local checks, so the
 * Airtable reads only cover projects that are otherwise ready to pay. It fails closed: a project that cannot be
 * proved to be in the unified database is excluded either way, with the reason naming why.
 */
async function applyUnifiedGate(
	client: DbOrTx,
	eligible: GrantCardProjectRow[],
	excluded: GrantCardExclusion[],
	ownWrites: ReadonlyMap<string, number>,
): Promise<{ eligible: GrantCardProjectRow[]; excluded: GrantCardExclusion[] }> {
	if (eligible.length === 0 || !getAirtableConfig()) return { eligible, excluded }

	const events = await client.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.where(entry => entry.targetId.in(eligible.map(row => row.projectId)))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const recordIds = recordIdsFromSyncEvents(events)
	const recordIdOf = (row: GrantCardProjectRow) => recordIds.get(`${row.projectId}:${Phase.DESIGN}`)
	const submitted = await readUnifiedSubmitted(eligible.map(recordIdOf).filter((id): id is string => Boolean(id)))
	// A Week 1 starter with money already recorded in Airtable is paid by the starter export, not the wave, which does not net that money off.
	const starterRecordIdList = eligible
		.filter(row => row.weekOneStarter)
		.map(recordIdOf)
		.filter((id): id is string => Boolean(id))
	const fundingGiven = await readStarterFundingGiven(starterRecordIdList)
	const starterBlock = (recordId: string): { reason: string; tone: GrantExclusionTone } | null => {
		const paid = fundingGiven?.get(recordId)
		if (fundingGiven === null || paid === undefined) return { reason: "Could not check Funding given", tone: "danger" }
		// The money this request is about to pay is the reason it is there, not a reason to refuse it.
		const own = ownWrites.get(recordId)
		if (own !== undefined && Math.abs(paid - own) < 0.005) return null
		return paid > 0 ? { reason: "Has Funding given in Airtable; the starter export pays it", tone: "muted" } : null
	}

	const kept: GrantCardProjectRow[] = []
	const gone = [...excluded]
	for (const row of eligible) {
		const recordId = recordIdOf(row)
		if (submitted && recordId && submitted.has(recordId)) {
			const block = row.weekOneStarter ? starterBlock(recordId) : null
			if (block === null) {
				kept.push(row)
				continue
			}
			gone.push({
				ownerId: row.ownerId,
				ownerName: row.ownerName,
				projectId: row.projectId,
				reason: block.reason,
				title: row.title,
				tone: block.tone,
			})
			continue
		}
		gone.push({
			ownerId: row.ownerId,
			ownerName: row.ownerName,
			projectId: row.projectId,
			reason: submitted ? "Not in the unified database" : "Could not check the unified database",
			title: row.title,
			// Waiting on the sync pipeline, not on anything the maker controls, so it reads apart from a maker fix.
			tone: submitted ? "info" : "danger",
		})
	}
	return { eligible: kept, excluded: gone }
}

/** Everything the admin needs to decide whether to press the button. */
export async function previewCardGrants(): Promise<GrantCardPreview> {
	const settings = await getProgramSettings()
	const preview = await buildPreview(db)
	const configured = isHcbConfigured()
	let balanceCents: number | null = null
	let balanceError: string | null = null
	if (configured)
		try {
			balanceCents = await readOrganizationBalanceCents()
		} catch (err) {
			balanceError = messageOf(err)
		}

	return {
		...preview,
		balanceCents,
		balanceError,
		canIssue:
			settings.payoutSource === PayoutSource.HCB
			&& configured
			&& balanceCents !== null
			&& preview.eligible.length > 0
			&& preview.totalCents > 0
			&& preview.totalCents <= balanceCents,
		configured,
		payoutSource: settings.payoutSource,
	}
}
