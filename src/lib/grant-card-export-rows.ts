import "server-only"
import { HcbGrantCardStatus, Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { applyReviewedDecisions, type ExportRowVerdict, reconcileExportRows } from "@/lib/grant-card-export-reconcile"
import { isWeekOneStarter } from "@/lib/grant-card-preview"
import { claimedGrantIds } from "@/lib/grant-card-state"
import { isHcbConfigured, listOrganizationCardGrants } from "@/lib/hcb"
import { bareGrantId, bufferTopUpCentsByGrant } from "@/lib/hcb-buffer-topups"
import db from "@/lib/prisma8"
import { restoreExportRows, supersedeLiveCards } from "@/lib/starter-card-records"
import { STARTER_TIER_ID } from "@/lib/starter-funding"
import { readStarterFundingGiven, setStarterFundingGiven, starterRecordIds } from "@/lib/starter-funding-sheet"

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
 * A row HCB holds a grant for stays live, and a Week 1 starter's `Funding given` is raised to that card. A row no grant can be is superseded, so its project can be paid again. Ambiguous rows are left alone for a person to check.
 *
 * Dry run unless `apply` is set. Every read happens before the first write, so an unreadable HCB list or Airtable stops the run with nothing changed.
 */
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
