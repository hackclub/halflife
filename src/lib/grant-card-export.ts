import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { PayoutSource, Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { grantCardCsv } from "@/lib/grant-card-csv"
import { buildPreview, type GrantCardProjectRow } from "@/lib/grant-card-preview"
import { lockKey } from "@/lib/locks"
import { configuredOrigin } from "@/lib/origin"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { readStarterFundingGiven, setStarterFundingGiven, starterRecordIds } from "@/lib/starter-funding-sheet"
import { parseDbTimestamp } from "@/lib/time"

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
