import "server-only"
import { AuditAction, logAuditTx } from "@/lib/audit"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import {
	applyReviewedDecisions,
	cardRecordForExportRow,
	type ExportRowCardRecord,
	type ExportRowVerdict,
	reconcileExportRows,
} from "@/lib/grant-card-export-reconcile"
import { grantCardFingerprint } from "@/lib/grant-card-policy"
import { isWeekOneStarter } from "@/lib/grant-card-preview"
import { claimedGrantIds } from "@/lib/grant-card-state"
import { type HcbCardGrantSummary, isHcbConfigured, listOrganizationCardGrants } from "@/lib/hcb"
import { bufferTopUpCentsByGrant } from "@/lib/hcb-buffer-topups"
import { spentFromReturn } from "@/lib/hcb-disbursements"
import { type GrantReturnFacts, readGrantIssuedCents, readGrantReturn } from "@/lib/hcb-grant-returns"
import { bareGrantId } from "@/lib/hcb-grant-url"
import { lockKey } from "@/lib/locks"
import { notifyFundingIssued } from "@/lib/notifications"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { restoreExportRows, supersedeLiveCards } from "@/lib/starter-card-records"
import { STARTER_TIER_ID } from "@/lib/starter-funding"
import { readStarterFundingGiven, setStarterFundingGiven, starterRecordIds } from "@/lib/starter-funding-sheet"
import { formatDbTimestamp } from "@/lib/time"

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
	/** How many landed rows became a card row: applied, or what an apply would record. */
	cardsRecorded: number
	/** Landed rows left alone because their project already holds a live card. */
	cardsSkipped: number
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

export interface ReconcileCsvExportRowsInput {
	apply: boolean
	/** Rows a person checked on HCB and found paid by the maker: they stay live and count as landed. */
	confirmPaid?: readonly string[]
	/** Rows a person checked and found with no payment: only these may be superseded, and only when the matcher calls them missing. */
	supersede?: readonly string[]
}

/**
 * Check every live CSV row against the card grants HCB holds, and bring the site in line with HCB.
 *
 * A row HCB holds a grant for stays live, and a Week 1 starter's `Funding given` is raised to that card. The card row the CSV import never wrote is recorded too, so the project's funding stage reads funded and a returned card earns its coins. A row no grant can be is superseded, so its project can be paid again. Ambiguous rows are left alone for a person to check.
 *
 * Dry run unless `apply` is set. Every read happens before the first write, so an unreadable HCB list, grant or Airtable stops the run with nothing changed.
 */
export async function reconcileCsvExportRows(input: ReconcileCsvExportRowsInput): Promise<CsvExportReconcileReport> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const rows = await db.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.include("themeProject", project => project.select("grantUsd", "starterProjectId", "tier", "title", "userId"))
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
	// A grant's amount also moves when an admin withdraws part of it. HCB then shows a figure the CSV row never had,
	// so the row is offered the amount HCB first gave the grant as well, or a paid project would read as unpaid.
	const issuedAmounts = await readIssuedAmounts(rows, candidates)
	const offered = [
		...candidates,
		...[...issuedAmounts].flatMap(([id, amountCents]) => {
			const grant = candidates.find(candidate => bareGrantId(candidate.id) === id)
			return grant === undefined ? [] : [{ ...grant, amountCents }]
		}),
	]
	// A canceled grant is a payment only when its balance came back, and the card row records what that left spent.
	// Asked only about grants that could be one of these rows' payments, before the first write as every read is.
	const returns = await readReturnsForRows(rows, offered)
	const { surplus, verdicts } = reconcileExportRows(
		rows.map(row => ({
			amountCents: row.amountCents,
			email: row.email,
			id: row.id,
			title: row.themeProject?.title ?? "",
		})),
		offered,
		claimed,
		new Set(returns.keys()),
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

	// A landed row's payment becomes the card row the CSV import never wrote. The grant is the full one HCB listed,
	// not the net form offered to the matcher, so a returned card's spend is measured against what it was given.
	const grantById = new Map<string, HcbCardGrantSummary>()
	for (const grant of candidates) {
		const id = bareGrantId(grant.id)
		if (!grantById.has(id)) grantById.set(id, grant)
	}
	const cardRows = new Map<string, ExportRowCardRecord>()
	for (const row of rows) {
		const verdict = verdictById.get(row.id)
		if (verdict?.kind !== "landed" || verdict.grantId === null || !row.themeProject) continue
		if (cardRows.has(row.themeProjectId)) continue
		const grant = grantById.get(bareGrantId(verdict.grantId))
		if (!grant) continue
		const found = returns.get(bareGrantId(grant.id)) ?? null
		cardRows.set(
			row.themeProjectId,
			cardRecordForExportRow({
				grant,
				project: row.themeProject,
				returned:
					found === null
						? null
						: {
								hcbStatus: found.hcbStatus,
								returnedAt: found.returnedAt,
								spentCents: spentFromReturn(grant.amountCents, found.returnedCents),
							},
				row,
			}),
		)
	}
	// A project that already holds a live card is left to that row: a second live row would break the card index and
	// pay the project twice.
	const liveProjects = new Set(
		cardRows.size === 0
			? []
			: (
					await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN })
						.where(card =>
							card.status.in([HcbGrantCardStatus.PENDING, HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]),
						)
						.where(card => card.supersededAt.isNull())
						.where(card => card.themeProjectId.in([...cardRows.keys()]))
						.select("themeProjectId")
						.all()
				).map(card => card.themeProjectId),
	)
	const toRecord = [...cardRows.values()].filter(row => !liveProjects.has(row.themeProjectId))
	const cardsRecorded = input.apply && toRecord.length > 0 ? await recordExportCards(toRecord) : toRecord.length

	// A recorded card is money the maker can now spend and the moment their funding stage reads funded, so they are told here – the CSV path's equivalent of the card process's issuance notice.
	if (input.apply)
		for (const record of toRecord)
			await notifyFundingIssued({
				amountCents: record.amountCents,
				phase: record.phase,
				themeProjectId: record.themeProjectId,
			})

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
		cardsRecorded,
		cardsSkipped: cardRows.size - toRecord.length,
		fundingWrites,
		grantsNotCanceled: list.rows.filter(grant => grant.status?.toLowerCase() !== "canceled").length,
		grantsRead: list.rows.length,
		leftLive,
		rows: reported,
		superseded: input.apply ? superseded : missing.length,
		surplusGrants: surplus.length,
	}
}

/**
 * The grants a row's payment could have been, asked what HCB shows going back. Only a grant HCB no longer calls
 * active can have returned anything, and only one with a row's maker and amount could be that row's payment; every
 * other grant is left to the matcher. Keyed by bare grant id.
 */
async function readReturnsForRows(
	rows: readonly { amountCents: number; email: string }[],
	grants: readonly HcbCardGrantSummary[],
): Promise<Map<string, GrantReturnFacts>> {
	const worthAsking = new Map<string, HcbCardGrantSummary>()
	for (const grant of grants) {
		if (grant.status?.toLowerCase() === "active") continue
		const id = bareGrantId(grant.id)
		if (worthAsking.has(id)) continue
		const email = grant.email?.trim().toLowerCase() ?? null
		if (email === null) continue
		if (!rows.some(row => row.email.trim().toLowerCase() === email && row.amountCents === grant.amountCents)) continue
		worthAsking.set(id, grant)
	}
	const returns = new Map<string, GrantReturnFacts>()
	for (const [id, grant] of worthAsking) {
		const found = await readGrantReturn(grant)
		if (found !== null) returns.set(id, found)
	}
	return returns
}

/**
 * What HCB first gave each grant whose maker has a row but whose current amount finds none of that maker's rows.
 * A withdrawal or top-up moves the amount after issue, so the exact match alone misses a card that did pay. One
 * request per such grant, read before the first write; only an amount a row was written for is kept.
 */
async function readIssuedAmounts(
	rows: readonly { amountCents: number; email: string }[],
	grants: readonly HcbCardGrantSummary[],
): Promise<Map<string, number>> {
	const worthAsking = new Map<string, HcbCardGrantSummary>()
	for (const grant of grants) {
		const id = bareGrantId(grant.id)
		if (worthAsking.has(id)) continue
		const email = grant.email?.trim().toLowerCase() ?? null
		if (email === null) continue
		const makerRows = rows.filter(row => row.email.trim().toLowerCase() === email)
		if (makerRows.length === 0) continue
		if (makerRows.some(row => row.amountCents === grant.amountCents)) continue
		worthAsking.set(id, grant)
	}
	const issued = new Map<string, number>()
	for (const [id, grant] of worthAsking) {
		const cents = await readGrantIssuedCents(grant)
		if (cents === null) continue
		const email = grant.email?.trim().toLowerCase() ?? ""
		if (!rows.some(row => row.email.trim().toLowerCase() === email && row.amountCents === cents)) continue
		issued.set(id, cents)
	}
	return issued
}

/**
 * Record the cards a CSV import made. One batch holds the run's rows, in one transaction and under the same lock the
 * waves take, so a wave and this cannot each claim the same project. The batch is completed on creation: every card
 * is already paid, and a returned one was paid before it came back.
 */
function recordExportCards(records: readonly ExportRowCardRecord[]): Promise<number> {
	return db.transaction(async tx => {
		await lockKey(tx, "grant-cards:issue")
		const totalCents = records.reduce((total, record) => total + record.amountCents, 0)
		const batch = await tx.orm.public.HcbGrantCardBatch.create({
			completedAt: formatDbTimestamp(new Date()),
			createdById: null,
			fingerprint: grantCardFingerprint(
				records.map(record => ({
					amountCents: record.amountCents,
					email: record.email,
					projectId: record.themeProjectId,
				})),
			),
			issuedCount: records.length,
			status: HcbGrantCardBatchStatus.COMPLETED,
			totalCents,
		})
		try {
			await tx.orm.public.HcbGrantCard.createAll(records.map(record => ({ ...record, batchId: batch.id })))
		} catch (err) {
			if (isUniqueViolation(err))
				throw new HttpError("CONFLICT", "A live card row already claims one of these projects; nothing was recorded")
			throw err
		}
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_CREATE_GRANT_CARD_BATCH,
			actorEmail: null,
			actorId: null,
			metadata: {
				cards: records.length,
				grants: records.map(record => bareGrantId(record.hcbCardGrantId)),
				source: "csv-import-reconcile",
				totalCents,
			},
			targetId: batch.id,
			targetType: "HcbGrantCardBatch",
		})
		return records.length
	})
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
