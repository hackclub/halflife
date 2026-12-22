import "server-only"
import { AuditAction, logAudit, logAuditTx } from "@/lib/audit"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isWeekOneStarter } from "@/lib/grant-card-preview"
import { type HcbCardGrantSummary, type listOrganizationCardGrants, reconcileCardGrantIssue } from "@/lib/hcb"
import { bareGrantId } from "@/lib/hcb-buffer-topups"
import type { CardGrantExpectation } from "@/lib/hcb-reconcile"
import db, { type DbOrTx } from "@/lib/prisma8"
import { STARTER_TIER_ID } from "@/lib/starter-funding"
import { writeStarterFundingGiven } from "@/lib/starter-funding-sheet"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** How long a claimed row is trusted as a live request, rather than a crash. */
export const ABANDONED_CARD_ATTEMPT_MS = 10 * 60_000

export interface GrantCardOutcome {
	amountCents: number
	error: string | null
	hcbCardGrantId: string | null
	id: string
	/** The maker the project belongs to, so the admin page can link straight to the project on their account. */
	ownerId: string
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

async function auditIssue(
	tx: DbOrTx,
	input: {
		admin: { email: string | null; id: string | null }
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

export async function markIssued(
	row: { amountCents: number; batchId: string; id: string; projectId: string; purpose: string | null },
	grant: { cardId: string | null; id: string; status: string | null },
	/** Null for a card the sync issued itself. */
	admin: { email: string | null; id: string | null },
	request: { ip: string | null; userAgent: string | null },
	/** False for a reissue: the maker's total funding is unchanged, so Airtable's `Funding given` is left alone. */
	countsAsNewFunding = true,
): Promise<void> {
	await db.transaction(async tx => {
		await tx.orm.public.HcbGrantCard.where({ id: row.id }).updateFirst({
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
	if (countsAsNewFunding) await recordStarterFunding(row.projectId, row.amountCents, request)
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

export async function markSkipped(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).updateFirst({
		error: reason,
		status: HcbGrantCardStatus.SKIPPED,
	})
}

export async function markFailed(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).updateFirst({
		error: reason,
		status: HcbGrantCardStatus.FAILED,
	})
}

export async function markAmbiguous(id: string, reason: string): Promise<void> {
	await db.orm.public.HcbGrantCard.where({ id }).updateFirst({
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
 * Re-read one lost-response attempt against the organisation's grant list, excluding every grant already claimed.
 *
 * The one spelling of list → reconcile → find the landed grant: the project-card reconcile, the shop-card reconcile and the shop create-failure path all answer landed/absent/ambiguous from here, differing only in how they mark the row afterwards. A landed grant HCB named but the list no longer carries comes back `grant: undefined`; what that means (refuse, or treat as unreadable) stays the caller's call.
 */
export async function reconcileAttemptAgainstList(
	list: Awaited<ReturnType<typeof listOrganizationCardGrants>>,
	expected: CardGrantExpectation,
): Promise<{ kind: "landed"; grant: HcbCardGrantSummary | undefined } | { kind: "absent" } | { kind: "ambiguous" }> {
	const reconciled = reconcileCardGrantIssue(list, expected, await claimedGrantIds())
	if (reconciled.kind !== "landed") return reconciled
	const grant = list.kind === "listed" ? list.rows.find(candidate => candidate.id === reconciled.grantId) : undefined
	return { grant, kind: "landed" }
}

export function toOutcome(
	row: { amountCents: number; id: string; themeProjectId: string; userId: string },
	status: HcbGrantCardStatus,
	error: string | null,
	hcbCardGrantId: string | null,
): GrantCardOutcome {
	return {
		amountCents: row.amountCents,
		error,
		hcbCardGrantId,
		id: row.id,
		ownerId: row.userId,
		projectId: row.themeProjectId,
		status,
		title: "",
	}
}

export async function refreshBatch(batchId: string): Promise<GrantCardBatchSummary> {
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

	const updated = await db.orm.public.HcbGrantCardBatch.where({ id: batchId }).updateFirst({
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

export function toBatchSummary(row: {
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
