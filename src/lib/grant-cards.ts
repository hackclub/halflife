import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { getAirtableConfig } from "@/lib/airtable/client"
import { recordIdsFromSyncEvents } from "@/lib/airtable/sync"
import { readUnifiedSubmitted } from "@/lib/airtable/ysws"
import { AuditAction, logAudit, logAuditTx, requestInfo } from "@/lib/audit"
import { starterProjectsFor } from "@/lib/config/onboarding"
import { displayName } from "@/lib/display-name"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PayoutSource, Phase, PhaseStatus, Theme } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { grantCardCsv } from "@/lib/grant-card-csv"
import { applyReviewedDecisions, type ExportRowVerdict, reconcileExportRows } from "@/lib/grant-card-export-reconcile"
import {
	GRANT_CARD_INVITE_MESSAGE,
	grantCardAmountCents,
	grantCardCapUsd,
	grantCardFingerprint,
	grantCardInstructions,
	grantCardPurpose,
	remainingAfterCancelledCards,
} from "@/lib/grant-card-policy"
import { isIdentityVerified } from "@/lib/hca-profile"
import {
	cancelCardGrant,
	createCardGrant,
	isHcbConfigured,
	listOrganizationCardGrants,
	readCardGrantSpend,
	readOrganizationBalanceCents,
	reconcileCardGrantIssue,
} from "@/lib/hcb"
import { bareGrantId, bufferTopUpCentsByGrant, refuseCancelOrRecordReturn } from "@/lib/hcb-buffer-topups"
import { lockKey } from "@/lib/locks"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { configuredOrigin } from "@/lib/origin"
import db, { type DbOrTx, isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { restoreExportRows, supersedeLiveCards } from "@/lib/starter-card-records"
import { STARTER_TIER_ID } from "@/lib/starter-funding"
import {
	readStarterFundingGiven,
	setStarterFundingGiven,
	starterRecordIds,
	writeStarterFundingGiven,
} from "@/lib/starter-funding-sheet"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/**
 * Issue HCB card grants for approved designs.
 *
 * A design approval is the funding decision, the BOM is the amount, and HCB is the payer. The batch is a snapshot: later approvals wait for the next press of the button, and a project already paid by card grant or by the legacy top-up is never included again.
 */

/** How long a claimed row is trusted as a live request, rather than a crash. */
export const ABANDONED_CARD_ATTEMPT_MS = 10 * 60_000

/** A batch processes a handful at a time, so one request stays inside the route's own timeout. */
export const GRANT_CARD_CHUNK_SIZE = 5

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

export interface GrantCardOutcome {
	amountCents: number
	error: string | null
	hcbCardGrantId: string | null
	id: string
	projectId: string
	status: HcbGrantCardStatus
	title: string
}

export interface GrantCardBatchSummary {
	ambiguousCount: number
	completedAt: Date | null
	createdAt: Date
	createdById: string | null
	failedCount: number
	id: string
	issuedCount: number
	skippedCount: number
	status: HcbGrantCardBatchStatus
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
async function buildPreview(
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

export interface CreateGrantCardBatchInput {
	admin: { email: string | null; id: string }
	fingerprint: string
}

/** Freeze exactly what the preview showed into one batch, before any money moves. */
export async function createGrantCardBatch(input: CreateGrantCardBatchInput): Promise<{
	batchId: string
	totalCents: number
}> {
	const settings = await getProgramSettings()
	if (settings.payoutSource !== PayoutSource.HCB)
		throw new HttpError("CONFLICT", "Payouts are not set to HCB card grants")
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const current = await buildPreview(db)
	if (current.eligible.length === 0) throw new HttpError("CONFLICT", "No approved project is ready for a card grant")
	if (current.fingerprint !== input.fingerprint)
		throw new HttpError("CONFLICT", "The list of projects or their BOM totals changed. Reload and try again")
	const balanceCents = await readOrganizationBalanceCents()
	if (current.totalCents > balanceCents)
		throw new HttpError("CONFLICT", "The batch costs more than the HCB balance. Nothing was created")

	const { ip, userAgent } = await requestInfo()
	const result = await db.transaction(async tx => {
		// One lock across every writer that claims a project for payment. The unique indexes are per table, so
		// without this an API batch and a CSV export (or a starter wave) can each pass their own check and both
		// claim the same project, paying it twice.
		await lockKey(tx, "grant-cards:issue")
		// Recompute inside the transaction too, so a BOM edit between the check above and this write cannot slip through.
		const snapshot = await buildPreview(tx)
		if (snapshot.fingerprint !== input.fingerprint)
			throw new HttpError("CONFLICT", "The list of projects or their BOM totals changed. Reload and try again")
		if (snapshot.eligible.length === 0) throw new HttpError("CONFLICT", "No approved project is ready for a card grant")

		const batch = await tx.orm.public.HcbGrantCardBatch.create({
			createdById: input.admin.id,
			fingerprint: snapshot.fingerprint,
			totalCents: snapshot.totalCents,
		})
		try {
			await tx.orm.public.HcbGrantCard.createAll(
				snapshot.eligible.map(row => ({
					amountCents: row.amountCents,
					batchId: batch.id,
					bomLineCount: row.bomLineCount,
					email: row.email,
					grantUsdCents: row.grantUsd === null ? null : Math.round(row.grantUsd * 100),
					phase: Phase.DESIGN,
					purpose: grantCardPurpose(row.title),
					themeProjectId: row.projectId,
					userId: row.ownerId,
				})),
			)
		} catch (err) {
			// A concurrent batch got there first. The partial unique index is what tells us; naming the reason is more useful than a generic conflict.
			if (isUniqueViolation(err)) throw new HttpError("CONFLICT", "Another batch already claimed one of these projects")
			throw err
		}

		await logAuditTx(tx, {
			action: AuditAction.ADMIN_CREATE_GRANT_CARD_BATCH,
			actorEmail: input.admin.email,
			actorId: input.admin.id,
			ip,
			metadata: {
				count: snapshot.eligible.length,
				fingerprint: snapshot.fingerprint,
				totalCents: snapshot.totalCents,
			},
			targetId: batch.id,
			targetType: "HcbGrantCardBatch",
			userAgent,
		})
		return { batchId: batch.id, totalCents: snapshot.totalCents }
	})

	return result
}

export interface CreateGrantCardExportInput {
	admin: { email: string | null; id: string }
	fingerprint: string
}

export interface GrantCardExportSummary {
	batchId: string
	count: number
	createdAt: Date
	totalCents: number
}

/**
 * Freeze a preview into an import file.
 *
 * The upload is half the payment: HCB creates the cards, Half Life only records which projects were in the file.
 * It is frozen the same way a batch is (fingerprint + atomic rows, audited as one action) so the file can be
 * re-downloaded exactly, and a project can never land in two of them – the unique index refuses that.
 */
export async function createGrantCardExportBatch(input: CreateGrantCardExportInput): Promise<{
	batchId: string
	csv: string
	filename: string
	totalCents: number
}> {
	const settings = await getProgramSettings()
	if (settings.payoutSource !== PayoutSource.HCB)
		throw new HttpError("CONFLICT", "Payouts are not set to HCB card grants")

	const current = await buildPreview(db)
	if (current.eligible.length === 0) throw new HttpError("CONFLICT", "No approved project is ready for a card grant")
	if (current.fingerprint !== input.fingerprint)
		throw new HttpError("CONFLICT", "The list of projects or their BOM totals changed. Reload and try again")

	const { ip, userAgent } = await requestInfo()
	// A starter's Funding given is written before its row can reach the CSV. If that write fails, nothing is exported.
	const { previous: previousStarterFunding, written: writtenStarterRows } = await writeStarterFunding(current.eligible)
	const result = await db
		.transaction(async tx => {
			// The same lock every other issuer takes: a batch creating a card while this export is being written
			// would otherwise claim the same project through a table this transaction did not check.
			await lockKey(tx, "grant-cards:issue")
			// Recompute inside the transaction too, so a BOM edit between the check above and this write cannot slip through. The starters' own writes are passed in, or the gate would refuse the starters that were just written for.
			const txPreview = await buildPreview(tx, writtenStarterRows)
			if (txPreview.fingerprint !== input.fingerprint)
				throw new HttpError("CONFLICT", "The list of projects or their BOM totals changed. Reload and try again")
			if (txPreview.eligible.length === 0)
				throw new HttpError("CONFLICT", "No approved project is ready for a card grant")

			const batch = await tx.orm.public.HcbCardGrantExportBatch.create({
				createdById: input.admin.id,
				fingerprint: txPreview.fingerprint,
				totalCents: txPreview.totalCents,
			})
			try {
				await tx.orm.public.HcbCardGrantExportRow.createAll(
					txPreview.eligible.map(row => ({
						amountCents: row.amountCents,
						batchId: batch.id,
						email: row.email,
						themeProjectId: row.projectId,
					})),
				)
			} catch (err) {
				// The unique index is what tells us; naming the reason is more useful than a generic conflict.
				if (isUniqueViolation(err))
					throw new HttpError("CONFLICT", "Another export already claimed one of these projects")
				throw err
			}

			await logAuditTx(tx, {
				action: AuditAction.ADMIN_CREATE_GRANT_CARD_EXPORT,
				actorEmail: input.admin.email,
				actorId: input.admin.id,
				ip,
				metadata: {
					count: txPreview.eligible.length,
					fingerprint: txPreview.fingerprint,
					totalCents: txPreview.totalCents,
				},
				targetId: batch.id,
				targetType: "HcbCardGrantExportBatch",
				userAgent,
			})
			return { batchId: batch.id, eligible: txPreview.eligible, totalCents: txPreview.totalCents }
		})
		.catch(async err => {
			await revertStarterFunding(previousStarterFunding, writtenStarterRows.keys())
			throw err
		})

	return {
		batchId: result.batchId,
		csv: grantCardCsv(
			result.eligible.map(row => ({
				amountCents: row.amountCents,
				email: row.email,
				projectId: row.projectId,
				title: row.title,
			})),
			configuredOrigin(),
		),
		filename: `hcb-card-grants-${result.batchId}.csv`,
		totalCents: result.totalCents,
	}
}

/** The most recent import files. Read-only history: the rows are the record of what each file held. */
export async function listGrantCardExports(limit: number): Promise<GrantCardExportSummary[]> {
	const batches = await db.orm.public.HcbCardGrantExportBatch.where({})
		.orderBy(row => row.createdAt.desc())
		.limit(limit)
		.all()
	if (batches.length === 0) return []
	const rows = await db.orm.public.HcbCardGrantExportRow.where(row => row.batchId.in(batches.map(b => b.id)))
		.select("batchId")
		.all()
	const counts = new Map<string, number>()
	for (const row of rows) counts.set(row.batchId, (counts.get(row.batchId) ?? 0) + 1)
	return batches.map(batch => ({
		batchId: batch.id,
		count: counts.get(batch.id) ?? 0,
		createdAt: parseDbTimestamp(batch.createdAt),
		totalCents: batch.totalCents,
	}))
}

/**
 * Rebuild the file a generated export held, or null if there is no such export.
 *
 * Superseded rows are left out. Their project was paid another way (or the card was cancelled), so re-downloading an
 * old file and uploading it again would create a second card for a project that has already been paid.
 */
export async function grantCardExportCsv(batchId: string): Promise<{ csv: string; filename: string } | null> {
	const rows = await db.orm.public.HcbCardGrantExportRow.where({ batchId })
		.where(row => row.supersededAt.isNull())
		.include("themeProject", project => project.select("title"))
		// The batch inserted its rows in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([row => row.createdAt.asc(), row => row.id.asc()])
		.select("amountCents", "email", "themeProjectId")
		.all()
	if (rows.length === 0) return null
	return {
		csv: grantCardCsv(
			rows.map(row => ({
				amountCents: row.amountCents,
				email: row.email,
				projectId: row.themeProjectId,
				title: row.themeProject?.title ?? "",
			})),
			configuredOrigin(),
		),
		filename: `hcb-card-grants-${batchId}.csv`,
	}
}

export interface ProcessGrantCardBatchInput {
	admin: { email: string | null; id: string }
	batchId: string
	limit?: number
}

export interface ProcessGrantCardBatchResult {
	batch: GrantCardBatchSummary
	outcomes: GrantCardOutcome[]
	remaining: number
}

function hcbStatusOf(err: unknown): number | null {
	if (!(err instanceof HttpError) || !isRecord(err.details)) return null
	const status = err.details.hcbStatus
	return typeof status === "number" ? status : null
}

async function auditIssue(
	tx: DbOrTx,
	input: {
		admin: { email: string | null; id: string }
		amountCents: number
		batchId: string
		cardId: string | null
		grantId: string
		ip: string | null
		projectId: string
		purpose: string
		userAgent: string | null
	},
): Promise<void> {
	await logAuditTx(tx, {
		action: AuditAction.ADMIN_ISSUE_GRANT_CARD,
		actorEmail: input.admin.email,
		actorId: input.admin.id,
		ip: input.ip,
		metadata: {
			amountCents: input.amountCents,
			batchId: input.batchId,
			cardId: input.cardId,
			grantId: input.grantId,
			purpose: input.purpose,
		},
		targetId: input.projectId,
		targetType: "ThemeProject",
		userAgent: input.userAgent,
	})
}

/**
 * Writes `Funding given` for each Week 1 starter in a card export, before its row can reach the CSV. Returns the rows written and their previous values, so an export that does not go ahead can put Airtable back exactly as it was.
 *
 * Throws, naming the starter, when one cannot be written. Writes already made are undone first, and the previous values are restored rather than zeroed: another export may have paid a figure that a failure here must not erase.
 */
async function writeStarterFunding(
	eligible: GrantCardProjectRow[],
): Promise<{ previous: Map<string, number>; written: Map<string, number> }> {
	const starters = eligible.filter(row => row.weekOneStarter)
	const recordIds = await starterRecordIds(starters.map(row => row.projectId))
	const before =
		recordIds.size === 0 ? new Map<string, number>() : await readStarterFundingGiven([...new Set(recordIds.values())])
	if (before === null)
		throw new HttpError("INTERNAL", "Funding given could not be read from Airtable, so nothing was exported")
	const written = new Map<string, number>()
	for (const row of starters) {
		const recordId = recordIds.get(`${row.projectId}:${Phase.DESIGN}`)
		const failure = recordId
			? await setStarterFundingGiven(recordId, row.amountCents / 100)
			: "No Airtable row is linked to this project"
		if (failure !== null) {
			await revertStarterFunding(before, written.keys())
			throw new HttpError(
				"INTERNAL",
				`Funding given could not be written for ${row.title || row.projectId}, so nothing was exported: ${failure}`,
			)
		}
		if (recordId) written.set(recordId, row.amountCents / 100)
	}
	return { previous: before, written }
}

/** Undoes `Funding given` writes made for an export that did not go ahead, restoring each row's own previous figure. */
async function revertStarterFunding(previous: ReadonlyMap<string, number>, recordIds: Iterable<string>): Promise<void> {
	for (const recordId of recordIds) {
		const failure = await setStarterFundingGiven(recordId, previous.get(recordId) ?? 0)
		if (failure !== null) console.error("[grant-cards] could not revert Funding given", recordId, failure)
	}
}

async function markIssued(
	row: { amountCents: number; batchId: string; id: string; projectId: string; purpose: string | null },
	grant: { cardId: string | null; id: string; status: string | null },
	admin: { email: string | null; id: string },
	request: { ip: string | null; userAgent: string | null },
): Promise<void> {
	await db.transaction(async tx => {
		await tx.orm.public.HcbGrantCard.where({ id: row.id }).update({
			cardId: grant.cardId,
			error: null,
			hcbCardGrantId: grant.id,
			hcbStatus: grant.status,
			issuedAt: formatDbTimestamp(new Date()),
			status: HcbGrantCardStatus.ISSUED,
		})
		await auditIssue(tx, {
			admin,
			amountCents: row.amountCents,
			batchId: row.batchId,
			cardId: grant.cardId,
			grantId: grant.id,
			ip: request.ip,
			projectId: row.projectId,
			purpose: row.purpose ?? "",
			userAgent: request.userAgent,
		})
	})
	await recordStarterFunding(row.projectId, row.amountCents, request)
}

/**
 * After a card is issued to a Week 1 starter, writes its total to Airtable's `Funding given`, so the starter export counts it.
 *
 * Best effort. The card is already on HCB and recorded here, and the export already counts the live card, so a failed write cannot make the starter owed again. The failure is audited, so it can be fixed in Airtable by hand.
 */
async function recordStarterFunding(
	projectId: string,
	amountCents: number,
	request: { ip: string | null; userAgent: string | null },
): Promise<void> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: projectId })
		.select("starterProjectId", "tier")
		.first()
	if (!project || !isWeekOneStarter(project.starterProjectId) || project.tier !== STARTER_TIER_ID) return
	const failure = await writeStarterFundingGiven(projectId, amountCents / 100)
	if (failure === null) return
	await logAudit({
		action: AuditAction.AIRTABLE_SYNC_FAILURE,
		actorEmail: null,
		actorId: null,
		metadata: { error: failure, field: "Funding given", ip: request.ip },
		targetId: projectId,
		targetType: "ThemeProject",
	})
}

async function markSkipped(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).update({
		error: reason,
		status: HcbGrantCardStatus.SKIPPED,
	})
}

async function markFailed(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).update({
		error: reason,
		status: HcbGrantCardStatus.FAILED,
	})
}

async function markAmbiguous(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).update({
		error: reason,
		status: HcbGrantCardStatus.AMBIGUOUS,
	})
}

/**
 * Every HCB grant id the site already holds, live or not, keyed the way HCB lists them.
 *
 * A reconcile must never match one of these again. Two of a maker's cards at the same tier are the same amount, so a
 * lost response that is allowed to pair with their other project's grant marks that grant against the wrong row,
 * fails the unique index, and leaves this row pending forever. A grant already recorded here was paid for something.
 *
 * Shop cards are included: they are paid to the same makers out of the same balance, and a reconcile in either path
 * must not claim a grant the other one already recorded.
 */
export async function claimedGrantIds(): Promise<Set<string>> {
	const claimed = new Set<string>()
	for (const card of await db.orm.public.HcbGrantCard.where({}).select("hcbCardGrantId").all())
		if (card.hcbCardGrantId) claimed.add(bareGrantId(card.hcbCardGrantId))
	for (const card of await db.orm.public.HcbShopGrantCard.where({}).select("hcbCardGrantId").all())
		if (card.hcbCardGrantId) claimed.add(bareGrantId(card.hcbCardGrantId))
	for (const topUp of await db.orm.public.HcbGrantTopUp.where({}).select("grantHashid").all())
		if (topUp.grantHashid) claimed.add(bareGrantId(topUp.grantHashid))
	return claimed
}

/**
 * Process the next chunk of a batch.
 *
 * A row is claimed with a compare-and-set before HCB is called, so two requests cannot both pay it. A failed create is never retried in place: the reconciliation below either finds the grant HCB made or leaves the row for a human.
 */
export async function processCardGrantBatch(input: ProcessGrantCardBatchInput): Promise<ProcessGrantCardBatchResult> {
	const settings = await getProgramSettings()
	if (settings.payoutSource !== PayoutSource.HCB)
		throw new HttpError("CONFLICT", "Payouts are not set to HCB card grants")
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const batch = await db.orm.public.HcbGrantCardBatch.whereUnique({ id: input.batchId }).first()
	if (!batch) throw new HttpError("NOT_FOUND", "Grant card batch not found")

	const limit = Math.min(Math.max(input.limit ?? GRANT_CARD_CHUNK_SIZE, 1), 20)
	const now = new Date()
	const cutoff = new Date(now.getTime() - ABANDONED_CARD_ATTEMPT_MS)
	const candidates = await db.orm.public.HcbGrantCard.where({
		batchId: input.batchId,
		status: HcbGrantCardStatus.PENDING,
	})
		.where(row => or(row.claimedAt.isNull(), row.claimedAt.lt(formatDbTimestamp(cutoff))))
		// Every row in a batch is inserted in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([row => row.createdAt.asc(), row => row.id.asc()])
		.limit(limit)
		.select(
			"amountCents",
			"batchId",
			"bomLineCount",
			"claimedAt",
			"createdAt",
			"email",
			"id",
			"purpose",
			"themeProjectId",
			"userId",
		)
		.all()

	const { ip, userAgent } = await requestInfo()
	const outcomes: GrantCardOutcome[] = []
	const titles = new Map<string, string>()
	// Every grant already recorded elsewhere, so a lost response in this chunk cannot claim one of them.
	const claimedGrants = await claimedGrantIds()
	const verified = new Map<string, Promise<boolean>>()
	const isVerified = (userId: string): Promise<boolean> => {
		const cached = verified.get(userId)
		if (cached) return cached
		const pending = isIdentityVerified(userId)
		verified.set(userId, pending)
		return pending
	}

	for (const candidate of candidates) {
		const claimed = await db.orm.public.HcbGrantCard.where({
			id: candidate.id,
			status: HcbGrantCardStatus.PENDING,
		})
			.where(row => or(row.claimedAt.isNull(), row.claimedAt.lt(formatDbTimestamp(cutoff))))
			.updateAndCount({ claimedAt: formatDbTimestamp(now) })
		if (claimed !== 1) continue

		const project = await db.orm.public.ThemeProject.whereUnique({ id: candidate.themeProjectId })
			.select(
				"bomTaxShippingUsd",
				"deletedAt",
				"designStatus",
				"grantUsd",
				"id",
				"starterProjectId",
				"tier",
				"title",
				"userId",
			)
			.include("bomItems", items => items.select("quantity", "unitCostUsd"))
			.include("user", user => user.select("bannedAt", "email", "fraudFlagged", "id", "name", "suspendedUntil"))
			.first()
		if (!project || project.deletedAt || !project.user) {
			await markSkipped(candidate.id, "Project no longer exists")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Project no longer exists", null))
			continue
		}
		titles.set(project.id, project.title)
		if (project.designStatus !== PhaseStatus.approved) {
			await markSkipped(candidate.id, "Design is no longer approved")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Design is no longer approved", null))
			continue
		}
		if (!project.grantUsd) {
			await markSkipped(candidate.id, "Project has no approved grant")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Project has no approved grant", null))
			continue
		}
		const block = payoutBlockReason(project.user)
		if (block) {
			await markSkipped(candidate.id, block)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, block, null))
			continue
		}

		// Either mark, the same as the preview and the un-approval path: a top-up HCB answered for but whose audit write then failed carries only its transaction id, and it is still money that moved.
		const paid = await db.orm.public.HcbGrantTopUp.where({
			phase: Phase.DESIGN,
			themeProjectId: project.id,
		})
			.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
			.first()
		if (paid) {
			await markSkipped(candidate.id, "Already paid by HCB top-up")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Already paid by HCB top-up", null))
			continue
		}

		// A card the maker handed back means the project has already been paid once. Reissuing it is an admin decision, never something a batch does on its own.
		const returnedCard = await db.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.RETURNED,
			themeProjectId: project.id,
		}).first()
		if (returnedCard) {
			const reason = "Already paid: the maker returned an earlier card grant"
			await markSkipped(candidate.id, reason)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, reason, null))
			continue
		}

		// A project in a live CSV export is already claimed for payment, even though that table is not the one this
		// batch's unique index covers. Checking it before the create is what keeps a batch and an export from paying
		// the same project when both were previewed a moment apart.
		const exported = await db.orm.public.HcbCardGrantExportRow.where({ themeProjectId: project.id })
			.where(row => row.supersededAt.isNull())
			.first()
		if (exported) {
			await markSkipped(candidate.id, "Already in an HCB CSV import")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Already in an HCB CSV import", null))
			continue
		}

		const capUsd = grantCardCapUsd(project.grantUsd, project.tier, isWeekOneStarter(project.starterProjectId))
		const fullCents = capUsd === null ? 0 : grantCardAmountCents(project.bomItems, project.bomTaxShippingUsd, capUsd)
		// The same netting the preview did, re-read here: a card cancelled between the two must not be paid twice.
		const cancelledCards = await db.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.CANCELED,
			themeProjectId: project.id,
		})
			.select("spentCents")
			.all()
		const amountCents = remainingAfterCancelledCards(fullCents, cancelledCards)
		if (capUsd === null || amountCents <= 0 || amountCents !== candidate.amountCents) {
			const reason =
				capUsd !== null && amountCents <= 0
					? "An earlier card was cancelled and left nothing to reissue"
					: "BOM total changed since the batch was made"
			await markSkipped(candidate.id, reason)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, reason, null))
			continue
		}

		if (!(await isVerified(project.userId))) {
			await markSkipped(candidate.id, "Maker's identity is not verified")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Maker's identity is not verified", null))
			continue
		}

		// The purpose the batch recorded, so a retry looks for the card that was really sent. A row from before the purpose named the project has none, and keeps the bare line it was sent with.
		const purpose = candidate.purpose ?? grantCardPurpose()

		// A row that was claimed earlier is a previous attempt, not a fresh one. It may have committed at HCB and lost
		// its response, so find out before sending again. Only an attempt known to be absent may proceed to create.
		if (candidate.claimedAt !== null) {
			const previous = await listOrganizationCardGrants().catch(() => null)
			if (!previous) {
				await markAmbiguous(candidate.id, "The earlier attempt could not be checked against HCB")
				outcomes.push(
					toOutcome(
						candidate,
						HcbGrantCardStatus.AMBIGUOUS,
						"The earlier attempt could not be checked against HCB",
						null,
					),
				)
				continue
			}
			const reconciled = reconcileCardGrantIssue(
				previous,
				{
					amountCents,
					attemptedAt: parseDbTimestamp(candidate.claimedAt),
					email: project.user.email,
					purpose,
				},
				claimedGrants,
			)
			if (reconciled.kind === "landed") {
				const grant = previous.kind === "listed" ? previous.rows.find(row => row.id === reconciled.grantId) : undefined
				if (grant) {
					await markIssued(
						{ amountCents, batchId: candidate.batchId, id: candidate.id, projectId: project.id, purpose },
						{ cardId: grant.cardId, id: grant.id, status: grant.status },
						input.admin,
						{ ip, userAgent },
					)
					claimedGrants.add(bareGrantId(grant.id))
					outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
					continue
				}
			}
			if (reconciled.kind === "ambiguous") {
				await markAmbiguous(candidate.id, "The earlier attempt may have created a grant. Check HCB before retrying")
				outcomes.push(
					toOutcome(
						candidate,
						HcbGrantCardStatus.AMBIGUOUS,
						"The earlier attempt may have created a grant. Check HCB before retrying",
						null,
					),
				)
				continue
			}
		}

		try {
			const grant = await createCardGrant({
				amountCents,
				email: project.user.email,
				instructions: grantCardInstructions(project.title, project.id, configuredOrigin()),
				inviteMessage: GRANT_CARD_INVITE_MESSAGE,
				purpose,
			})
			const responseEmail = grant.email?.trim().toLowerCase()
			const wrongAmount = grant.amountCents !== amountCents
			if (wrongAmount || !responseEmail || responseEmail !== project.user.email.trim().toLowerCase()) {
				// The money has moved. Cancel it if HCB will let us, and never let this look like a clean issue. The grant id
				// stays in the reason so a cancel HCB refused is still findable after the page is reloaded.
				await cancelCardGrant(grant.id).catch(() => undefined)
				const reason = wrongAmount
					? `HCB issued grant ${grant.id} for ${formatUsd(grant.amountCents / 100)} instead of ${formatUsd(amountCents / 100)}. Check it on HCB before retrying`
					: `HCB reported a different owner for grant ${grant.id}. Cancel it on HCB and check before retrying`
				await markAmbiguous(candidate.id, reason)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, reason, grant.id))
				continue
			}

			await markIssued(
				{
					amountCents,
					batchId: candidate.batchId,
					id: candidate.id,
					projectId: project.id,
					purpose,
				},
				{ cardId: grant.cardId, id: grant.id, status: grant.status },
				input.admin,
				{ ip, userAgent },
			)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
		} catch (err) {
			const status = hcbStatusOf(err)
			const message = messageOf(err)
			// A 4xx is HCB refusing the request, not losing its answer. A 5xx, timeout or network failure can have committed.
			if (status !== null && status >= 400 && status < 500) {
				await markFailed(candidate.id, message)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null))
				continue
			}

			// Ask HCB what the attempt left behind before deciding whether a retry is safe.
			const list = await listOrganizationCardGrants().catch(() => null)
			if (!list) {
				await markAmbiguous(candidate.id, `${message}. HCB could not be read afterwards`)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null))
				continue
			}
			const reconciled = reconcileCardGrantIssue(
				list,
				{
					amountCents,
					attemptedAt: parseDbTimestamp(candidate.claimedAt ?? candidate.createdAt),
					email: project.user.email,
					purpose,
				},
				claimedGrants,
			)
			if (reconciled.kind === "landed") {
				const grant = list.kind === "listed" ? list.rows.find(row => row.id === reconciled.grantId) : undefined
				if (grant) {
					await markIssued(
						{
							amountCents,
							batchId: candidate.batchId,
							id: candidate.id,
							projectId: project.id,
							purpose,
						},
						{ cardId: grant.cardId, id: grant.id, status: grant.status },
						input.admin,
						{ ip, userAgent },
					)
					claimedGrants.add(bareGrantId(grant.id))
					outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
					continue
				}
			}
			if (reconciled.kind === "absent") {
				await markFailed(candidate.id, `${message}. No matching grant landed`)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null))
				continue
			}

			await markAmbiguous(candidate.id, `${message}. Check the grant on HCB before retrying`)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null))
		}
	}

	for (const outcome of outcomes) outcome.title = titles.get(outcome.projectId) ?? outcome.title

	const summary = await refreshBatch(input.batchId)
	return { batch: summary, outcomes, remaining: await remainingCount(input.batchId) }
}

function toOutcome(
	row: { amountCents: number; id: string; themeProjectId: string },
	status: HcbGrantCardStatus,
	error: string | null,
	hcbCardGrantId: string | null,
): GrantCardOutcome {
	return {
		amountCents: row.amountCents,
		error,
		hcbCardGrantId,
		id: row.id,
		projectId: row.themeProjectId,
		status,
		title: "",
	}
}

async function remainingCount(batchId: string): Promise<number> {
	const { count } = await db.orm.public.HcbGrantCard.where({
		batchId,
		status: HcbGrantCardStatus.PENDING,
	}).aggregate(a => ({ count: a.count() }))
	return count
}

async function refreshBatch(batchId: string): Promise<GrantCardBatchSummary> {
	const batch = await db.orm.public.HcbGrantCardBatch.whereUnique({ id: batchId }).first()
	if (!batch) throw new HttpError("NOT_FOUND", "Grant card batch not found")
	const rows = await db.orm.public.HcbGrantCard.where({ batchId }).select("status").all()
	const counts = {
		ambiguous: 0,
		canceled: 0,
		failed: 0,
		issued: 0,
		pending: 0,
		returned: 0,
		skipped: 0,
	}
	for (const row of rows)
		if (row.status === HcbGrantCardStatus.AMBIGUOUS) counts.ambiguous += 1
		else if (row.status === HcbGrantCardStatus.CANCELED) counts.canceled += 1
		else if (row.status === HcbGrantCardStatus.FAILED) counts.failed += 1
		else if (row.status === HcbGrantCardStatus.ISSUED) counts.issued += 1
		else if (row.status === HcbGrantCardStatus.RETURNED) counts.returned += 1
		else if (row.status === HcbGrantCardStatus.SKIPPED) counts.skipped += 1
		else counts.pending += 1

	// A returned card was issued before it came back, so it counts here exactly as it counts in `issuedCount` below: a batch whose cards all came back did its job.
	const issuedOrReturned = counts.issued + counts.returned
	const status =
		counts.pending > 0
			? HcbGrantCardBatchStatus.PROCESSING
			: issuedOrReturned > 0 && counts.failed + counts.ambiguous + counts.skipped + counts.canceled === 0
				? HcbGrantCardBatchStatus.COMPLETED
				: issuedOrReturned > 0
					? HcbGrantCardBatchStatus.PARTIAL
					: HcbGrantCardBatchStatus.FAILED

	const updated = await db.orm.public.HcbGrantCardBatch.where({ id: batchId }).update({
		ambiguousCount: counts.ambiguous,
		completedAt: counts.pending === 0 ? (batch.completedAt ?? formatDbTimestamp(new Date())) : null,
		failedCount: counts.failed,
		// A returned card was issued before it came back, so it still counts as issued: the batch did its job, the maker gave the money back.
		issuedCount: counts.issued + counts.returned,
		skippedCount: counts.skipped,
		status,
	})
	if (!updated) throw new HttpError("NOT_FOUND", "Grant card batch not found")
	return toBatchSummary(updated)
}

function toBatchSummary(row: {
	ambiguousCount: number
	completedAt: string | null
	createdAt: string
	createdById: string | null
	failedCount: number
	id: string
	issuedCount: number
	skippedCount: number
	status: HcbGrantCardBatchStatus
	totalCents: number
}): GrantCardBatchSummary {
	return {
		ambiguousCount: row.ambiguousCount,
		completedAt: parseNullableTimestamp(row.completedAt),
		createdAt: parseDbTimestamp(row.createdAt),
		createdById: row.createdById,
		failedCount: row.failedCount,
		id: row.id,
		issuedCount: row.issuedCount,
		skippedCount: row.skippedCount,
		status: row.status,
		totalCents: row.totalCents,
	}
}

/** Re-read an ambiguous attempt against HCB. A match is marked issued; no match makes it retryable. */
export async function reconcileGrantCard(
	id: string,
	admin: { email: string | null; id: string },
): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (
		row.status === HcbGrantCardStatus.ISSUED
		|| row.status === HcbGrantCardStatus.CANCELED
		|| row.status === HcbGrantCardStatus.RETURNED
	)
		return toOutcome(row, row.status, row.error, row.hcbCardGrantId)
	// A pending row may be in another request's hands right now; reconciling it could race the create and mark it failed
	// while HCB issues the grant. Only the two states the UI offers can be checked.
	if (row.status !== HcbGrantCardStatus.AMBIGUOUS && row.status !== HcbGrantCardStatus.FAILED)
		throw new HttpError("CONFLICT", "Only an ambiguous or failed grant can be checked against HCB")

	const list = await listOrganizationCardGrants()
	const reconciled = reconcileCardGrantIssue(
		list,
		{
			amountCents: row.amountCents,
			attemptedAt: parseDbTimestamp(row.claimedAt ?? row.createdAt),
			email: row.email,
			purpose: row.purpose ?? grantCardPurpose(),
		},
		await claimedGrantIds(),
	)
	if (reconciled.kind === "landed") {
		const grant = list.kind === "listed" ? list.rows.find(candidate => candidate.id === reconciled.grantId) : undefined
		if (!grant) throw new HttpError("CONFLICT", "HCB named a grant Half Life could not read")
		const { ip, userAgent } = await requestInfo()
		await markIssued(
			{
				amountCents: row.amountCents,
				batchId: row.batchId,
				id: row.id,
				projectId: row.themeProjectId,
				purpose: row.purpose,
			},
			{ cardId: grant.cardId, id: grant.id, status: grant.status },
			admin,
			{ ip, userAgent },
		)
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.ISSUED, null, grant.id)
	}
	if (reconciled.kind === "absent") {
		await markFailed(row.id, "No matching grant landed. It is safe to retry")
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.FAILED, "No matching grant landed. It is safe to retry", null)
	}
	await markAmbiguous(row.id, "More than one matching grant, or HCB could not be read. Check HCB before retrying")
	await refreshBatch(row.batchId)
	return toOutcome(
		row,
		HcbGrantCardStatus.AMBIGUOUS,
		"More than one matching grant, or HCB could not be read. Check HCB before retrying",
		null,
	)
}

/** Cancel a live grant and record the refund of its remaining balance. */
export async function cancelGrantCard(
	id: string,
	admin: { email: string | null; id: string },
): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (!row.hcbCardGrantId) throw new HttpError("CONFLICT", "This grant has no HCB id to cancel")
	if (row.status === HcbGrantCardStatus.CANCELED)
		return toOutcome(row, HcbGrantCardStatus.CANCELED, row.error, row.hcbCardGrantId)
	// A returned card is already settled: the maker gave the balance back. Writing CANCELED over it would drop the record of that return.
	if (row.status === HcbGrantCardStatus.RETURNED)
		throw new HttpError("CONFLICT", "The maker already returned this grant")

	// Read the spend before cancelling: HCB returns the unspent balance to the org on cancel, so afterwards there is
	// no way to tell how much of the card was used. A number we cannot read means the project would be payable in
	// full again, so the cancellation is refused rather than recorded blind.
	//
	// It is written to the row before HCB is called, and a retry uses what is already there. HCB cannot be un-cancelled, so the pair cannot be made atomic; recording the figure first means a failure between the two leaves a cancelled card whose spend is still known, rather than one that has to be read from a card that is gone.
	const knownSpent = row.spentCents
	const spend = knownSpent === null ? await readCardGrantSpend(row.hcbCardGrantId) : null
	const spentCents =
		knownSpent
		?? spend?.spentCents
		?? (spend?.amountCents !== null && spend?.amountCents !== undefined && spend.balanceCents !== null
			? Math.max(0, spend.amountCents - spend.balanceCents)
			: null)
	if (spentCents === null)
		throw new HttpError(
			"CONFLICT",
			"HCB could not say what this card has spent, so cancelling it would make the project payable in full again. Try again once HCB answers.",
		)
	if (knownSpent === null) await db.orm.public.HcbGrantCard.where({ id }).update({ spentCents })

	try {
		await cancelCardGrant(row.hcbCardGrantId)
	} catch (err) {
		await refuseCancelOrRecordReturn(err, "project", id, row.hcbCardGrantId)
	}
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await tx.orm.public.HcbGrantCard.where({ id }).update({
			canceledAt: formatDbTimestamp(new Date()),
			hcbStatus: "canceled",
			spentCents,
			status: HcbGrantCardStatus.CANCELED,
		})
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_CANCEL_GRANT_CARD,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: { amountCents: row.amountCents, grantId: row.hcbCardGrantId, spentCents },
			targetId: row.themeProjectId,
			targetType: "ThemeProject",
			userAgent,
		})
	})
	await refreshBatch(row.batchId)
	return toOutcome(row, HcbGrantCardStatus.CANCELED, null, row.hcbCardGrantId)
}

export interface GrantCardBatchDetail extends GrantCardBatchSummary {
	cards: GrantCardOutcome[]
}

export async function getGrantCardBatch(id: string): Promise<GrantCardBatchDetail | null> {
	const row = await db.orm.public.HcbGrantCardBatch.whereUnique({ id }).first()
	if (!row) return null
	const cards = await db.orm.public.HcbGrantCard.where({ batchId: id })
		// Every row in a batch is inserted in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([card => card.createdAt.asc(), card => card.id.asc()])
		.select("amountCents", "error", "hcbCardGrantId", "id", "status", "themeProjectId")
		.include("themeProject", project => project.select("title"))
		.all()
	return {
		...toBatchSummary(row),
		cards: cards.map(card =>
			Object.assign(toOutcome(card, card.status, card.error, card.hcbCardGrantId), {
				title: card.themeProject?.title ?? "",
			}),
		),
	}
}

export async function listGrantCardBatches(limit = 10): Promise<GrantCardBatchSummary[]> {
	const rows = await db.orm.public.HcbGrantCardBatch.orderBy([
		batch => batch.createdAt.desc(),
		batch => batch.id.desc(),
	])
		.limit(limit)
		.all()
	return rows.map(toBatchSummary)
}

export interface IssuedGrantCardRow {
	amountCents: number
	batchId: string
	hcbCardGrantId: string | null
	id: string
	issuedAt: Date | null
	projectId: string
	title: string
}

/** Every card grant HCB has issued, newest first. Returned and cancelled cards are left out: they are no longer live. */
export async function listIssuedGrantCards(): Promise<IssuedGrantCardRow[]> {
	const rows = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
		.orderBy([card => card.issuedAt.desc(), card => card.id.desc()])
		.select("amountCents", "batchId", "hcbCardGrantId", "id", "issuedAt", "themeProjectId")
		.include("themeProject", project => project.select("title"))
		.all()
	return rows.map(card => ({
		amountCents: card.amountCents,
		batchId: card.batchId,
		hcbCardGrantId: card.hcbCardGrantId,
		id: card.id,
		issuedAt: parseNullableTimestamp(card.issuedAt),
		projectId: card.themeProjectId,
		title: card.themeProject?.title ?? "",
	}))
}

export interface CsvExportReconcileRow {
	amountCents: number
	email: string
	reason: string
	rowId: string
	title: string
	verdict: ExportRowVerdict["kind"]
}

export interface CsvExportFundingWrite {
	/** Why the write failed, or null when it was made (or would be, in a dry run). */
	error: string | null
	projectId: string
	recordId: string
	targetUsd: number
	title: string
}

export interface CsvExportReconcileReport {
	applied: boolean
	fundingWrites: CsvExportFundingWrite[]
	/** How many of those are not canceled. This is the figure to compare with HCB's own card grant count, which leaves cancelled grants out. */
	grantsNotCanceled: number
	/** How many card grants HCB listed, canceled ones included. */
	grantsRead: number
	/** Missing rows not on the supersede list, which stay live. */
	leftLive: number
	rows: CsvExportReconcileRow[]
	/** Missing rows on the supersede list: what an apply supersedes, or would. */
	superseded: number
	surplusGrants: number
}

/**
 * Check every live CSV row against the card grants HCB holds, and bring the site in line with HCB.
 *
 * A row HCB holds a grant for stays live, and a Week 1 starter's `Funding given` is raised to that card. A row no grant can be is superseded, so its project can be paid again. Ambiguous rows are left alone for a person to check.
 *
 * Dry run unless `apply` is set. Every read happens before the first write, so an unreadable HCB list or Airtable stops the run with nothing changed.
 */
export interface ReconcileCsvExportRowsInput {
	apply: boolean
	/** Rows a person checked on HCB and found paid by the maker: they stay live and count as landed. */
	confirmPaid?: readonly string[]
	/** Rows a person checked and found with no payment: only these may be superseded, and only when the matcher calls them missing. */
	supersede?: readonly string[]
}

export async function reconcileCsvExportRows(input: ReconcileCsvExportRowsInput): Promise<CsvExportReconcileReport> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const rows = await db.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.include("themeProject", project => project.select("starterProjectId", "tier", "title"))
		.select("amountCents", "email", "id", "themeProjectId")
		.all()
	// Every HCB grant the site has ever recorded, live or not, is already accounted for, so none of them can confirm a CSV row.
	const claimed = await claimedGrantIds()

	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		throw new HttpError("INTERNAL", "HCB's card grant list could not be read, so nothing was reconciled")

	// A manual top-up is sometimes already in HCB's amount and sometimes not, so a grant with buffer top-ups is offered to the matcher both ways. Either form matching a CSV row counts, so this can only keep a row live by mistake, never supersede one by mistake.
	const buffered = await bufferTopUpCentsByGrant()
	const candidates = list.rows.flatMap(grant => {
		const topUp = buffered.get(bareGrantId(grant.id)) ?? 0
		if (topUp === 0) return [grant]
		return [grant, { ...grant, amountCents: grant.amountCents - topUp }]
	})
	const { surplus, verdicts } = reconcileExportRows(
		rows.map(row => ({ amountCents: row.amountCents, email: row.email, id: row.id })),
		candidates,
		claimed,
	)
	const confirmPaid = new Set(input.confirmPaid)
	const supersedeList = new Set(input.supersede)
	const liveIds = new Set(rows.map(row => row.id))
	for (const id of [...confirmPaid, ...supersedeList])
		if (!liveIds.has(id))
			throw new HttpError("CONFLICT", `${id} is not a live CSV export row, so it cannot be reviewed`)
	const verdictById = new Map(
		applyReviewedDecisions(verdicts, { confirmedPaid: confirmPaid, supersede: supersedeList }).map(verdict => [
			verdict.rowId,
			verdict,
		]),
	)
	const reported: CsvExportReconcileRow[] = rows.map(row => {
		const verdict = verdictById.get(row.id)
		return {
			amountCents: row.amountCents,
			email: row.email,
			reason: verdict?.reason ?? "Not checked",
			rowId: row.id,
			title: row.themeProject?.title ?? "",
			verdict: verdict?.kind ?? "ambiguous",
		}
	})

	// Read Funding given for the confirmed Week 1 starters before anything is written, so an unreadable Airtable stops the run here.
	const starterRows = rows.filter(row => {
		const project = row.themeProject
		if (!project) return false
		return (
			verdictById.get(row.id)?.kind === "landed"
			&& isWeekOneStarter(project.starterProjectId)
			&& project.tier === STARTER_TIER_ID
		)
	})
	const recordIds = await starterRecordIds(starterRows.map(row => row.themeProjectId))
	const starterTargets = starterRows.flatMap(row => {
		const recordId = recordIds.get(`${row.themeProjectId}:${Phase.DESIGN}`)
		if (!recordId) return []
		return [
			{
				projectId: row.themeProjectId,
				recordId,
				targetUsd: row.amountCents / 100,
				title: row.themeProject?.title ?? "",
			},
		]
	})
	const paid =
		starterTargets.length === 0
			? new Map<string, number>()
			: await readStarterFundingGiven(starterTargets.map(target => target.recordId))
	if (paid === null)
		throw new HttpError("INTERNAL", "Funding given could not be read from Airtable, so nothing was reconciled")

	const fundingWrites: CsvExportFundingWrite[] = []
	for (const target of starterTargets) {
		if ((paid.get(target.recordId) ?? 0) >= target.targetUsd - 0.005) continue
		const error = input.apply ? await setStarterFundingGiven(target.recordId, target.targetUsd) : null
		fundingWrites.push({
			error,
			projectId: target.projectId,
			recordId: target.recordId,
			targetUsd: target.targetUsd,
			title: target.title,
		})
	}

	const missing = reported
		.filter(row => row.verdict === "missing" && supersedeList.has(row.rowId))
		.map(row => row.rowId)
	const leftLive = reported.filter(row => row.verdict === "missing" && !supersedeList.has(row.rowId)).length
	const superseded =
		input.apply && missing.length > 0
			? await supersedeLiveCards(missing, "No HCB card grant matches this CSV row. Reconciled against HCB")
			: 0

	return {
		applied: input.apply,
		fundingWrites,
		grantsNotCanceled: list.rows.filter(grant => grant.status?.toLowerCase() !== "canceled").length,
		grantsRead: list.rows.length,
		leftLive,
		rows: reported,
		superseded: input.apply ? superseded : missing.length,
		surplusGrants: surplus.length,
	}
}

/** Put superseded CSV rows back to live, for projects a later check found paid. Refuses unknown ids. */
export async function restoreCsvExportRows(rowIds: readonly string[], reason: string): Promise<number> {
	if (rowIds.length === 0) return 0
	const superseded = (
		await db.orm.public.HcbCardGrantExportRow.where({}).select("id", "themeProjectId", "supersededAt").all()
	).filter(row => rowIds.includes(row.id) && row.supersededAt !== null)
	// A project that already has a live card, or one the maker returned, has been dealt with. Restoring its row would offer it to the next wave, which is how a returned card gets paid a second time.
	const paidCards = await db.orm.public.HcbGrantCard.where({})
		.where(card =>
			card.status.in([
				HcbGrantCardStatus.PENDING,
				HcbGrantCardStatus.ISSUED,
				HcbGrantCardStatus.AMBIGUOUS,
				HcbGrantCardStatus.RETURNED,
			]),
		)
		.where(card => card.supersededAt.isNull())
		.select("status", "themeProjectId")
		.all()
	const paidProjects = new Set(paidCards.map(card => card.themeProjectId))
	const blocked = superseded.filter(row => paidProjects.has(row.themeProjectId))
	if (blocked.length > 0)
		throw new HttpError(
			"CONFLICT",
			`${blocked.length} row(s) belong to a project that already has a card grant; reissuing one is a decision to make on HCB, not a restore`,
		)
	return restoreExportRows(
		superseded.map(row => row.id),
		reason,
	)
}
