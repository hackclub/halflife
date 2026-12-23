import "server-only"
import { AuditAction, logAuditTx } from "@/lib/audit"
import { HcbGrantCardStatus, Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { grantCardFingerprint } from "@/lib/grant-card-policy"
import { lockKey } from "@/lib/locks"
import db, { type DbOrTx, isUniqueViolation } from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

/**
 * The starter cards the site knows about, so a future CSV wave or starter export cannot pay the same project twice.
 *
 * A card goes into `hcb_card_grant_export_row` the way a CSV export does: one batch, one row per card, in one transaction. The unique index only covers live rows, so a card cancelled on HCB is superseded here and its project can be paid again.
 */

export interface RecordedCard {
	amountCents: number
	email: string
	projectId: string
}

/** Record a batch of starter cards. A project with a live row already refuses the whole batch, so nothing is half-recorded. */
export const recordStarterCards = (cards: readonly RecordedCard[]): Promise<{ batchId: string; totalCents: number }> =>
	db.transaction(tx => recordCardsTx(tx, cards))

async function recordCardsTx(
	tx: DbOrTx,
	cards: readonly RecordedCard[],
): Promise<{ batchId: string; totalCents: number }> {
	const totalCents = cards.reduce((sum, card) => sum + card.amountCents, 0)
	const fingerprint = grantCardFingerprint(
		cards.map(card => ({ amountCents: card.amountCents, email: card.email, projectId: card.projectId })),
	)
	if (cards.length === 0) throw new HttpError("CONFLICT", "No cards to record")
	// The same lock the card batch and CSV export take, so a starter wave cannot claim a project that one of
	// them is claiming at the same moment through a different table.
	await lockKey(tx, "grant-cards:issue")
	const batch = await tx.orm.public.HcbCardGrantExportBatch.create({
		createdById: null,
		fingerprint,
		totalCents,
	})
	try {
		await tx.orm.public.HcbCardGrantExportRow.createAll(
			cards.map(card => ({
				amountCents: card.amountCents,
				batchId: batch.id,
				email: card.email,
				themeProjectId: card.projectId,
			})),
		)
	} catch (err) {
		if (isUniqueViolation(err))
			throw new HttpError("CONFLICT", "A live card is already recorded for one of these projects")
		throw err
	}
	await logAuditTx(tx, {
		action: AuditAction.ADMIN_CREATE_GRANT_CARD_EXPORT,
		actorEmail: null,
		actorId: null,
		metadata: { batchId: batch.id, cards: cards.length, source: "starter-funding-export", totalCents },
	})
	return { batchId: batch.id, totalCents }
}

/**
 * Supersede these export rows, when their HCB cards have been cancelled. Only live rows are touched, and the caller names the rows, so a card recorded for a starter in this run can never be superseded by mistake.
 */
export const supersedeLiveCards = (rowIds: readonly string[], reason: string): Promise<number> =>
	db.transaction(tx => supersedeCardsTx(tx, rowIds, reason))

async function supersedeCardsTx(tx: DbOrTx, rowIds: readonly string[], reason: string): Promise<number> {
	if (rowIds.length === 0) return 0
	const rows = await tx.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.where(row => row.id.in([...rowIds]))
		.select("amountCents", "id", "themeProjectId")
		.all()
	if (rows.length === 0) return 0
	// One row at a time: a single update filtered on a list of IDs saved only one of the rows in practice. Each row is then read back, so a row that did not save fails the whole transaction.
	const supersededAt = formatDbTimestamp(new Date())
	for (const row of rows) await tx.orm.public.HcbCardGrantExportRow.where({ id: row.id }).updateFirst({ supersededAt })
	const stillLive = await tx.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.where(row => row.id.in(rows.map(r => r.id)))
		.select("id")
		.all()
	if (stillLive.length > 0)
		throw new HttpError("INTERNAL", `${stillLive.length} row(s) did not save as superseded; nothing was changed`)
	await logAuditTx(tx, {
		action: AuditAction.ADMIN_SUPERSEDE_GRANT_CARD_EXPORT,
		actorEmail: null,
		actorId: null,
		metadata: {
			reason,
			rows: rows.map(r => ({ amountCents: r.amountCents, projectId: r.themeProjectId })),
		},
	})
	return rows.length
}

/** Replace a project's live rows with one for its new total. In one transaction, so a crash cannot leave a paid project with no live row, which the next wave would pay again. */
export const replaceStarterCard = (rowIds: readonly string[], reason: string, card: RecordedCard): Promise<void> =>
	db.transaction(async tx => {
		await lockKey(tx, "grant-cards:issue")
		await supersedeCardsTx(tx, rowIds, reason)
		await recordCardsTx(tx, [card])
	})

/** The IDs of each project's live export rows, so a card can be superseded by row. */
export async function liveRowIdsByProject(projectIds: readonly string[]): Promise<Map<string, string[]>> {
	const byProject = new Map<string, string[]>()
	if (projectIds.length === 0) return byProject
	const rows = await db.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.where(row => row.themeProjectId.in([...projectIds]))
		.select("id", "themeProjectId")
		.all()
	for (const row of rows) byProject.set(row.themeProjectId, [...(byProject.get(row.themeProjectId) ?? []), row.id])
	return byProject
}

/**
 * The live card the grant wave issued for each project, in cents. A card still pending or awaiting reconciliation counts, so a retry cannot pay the starter again. A project with none is left out of the map.
 */
export async function liveWaveCardCents(projectIds: readonly string[]): Promise<Map<string, number>> {
	const cents = new Map<string, number>()
	if (projectIds.length === 0) return cents
	const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN })
		.where(card =>
			card.status.in([HcbGrantCardStatus.PENDING, HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]),
		)
		.where(card => card.supersededAt.isNull())
		.where(card => card.themeProjectId.in([...projectIds]))
		.select("amountCents", "themeProjectId")
		.all()
	for (const card of cards)
		cents.set(card.themeProjectId, Math.max(cents.get(card.themeProjectId) ?? 0, card.amountCents))
	return cents
}

/** The live recorded card for each project, in cents. A project with none is left out of the map. */
export async function liveRecordedCents(projectIds: readonly string[]): Promise<Map<string, number>> {
	const recorded = new Map<string, number>()
	if (projectIds.length === 0) return recorded
	const rows = await db.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNull())
		.where(row => row.themeProjectId.in([...projectIds]))
		.select("amountCents", "themeProjectId")
		.all()
	for (const row of rows) recorded.set(row.themeProjectId, row.amountCents)
	return recorded
}

/**
 * Put superseded export rows back to live, when a later check finds the project was paid after all (a manual top-up on the HCB grant, or a reissue). Only rows that are superseded are touched, and each one is audited with the reason.
 */
export function restoreExportRows(rowIds: readonly string[], reason: string): Promise<number> {
	return db.transaction(async tx => {
		if (rowIds.length === 0) return 0
		const rows = await tx.orm.public.HcbCardGrantExportRow.where(row => row.supersededAt.isNotNull())
			.where(row => row.id.in([...rowIds]))
			.select("amountCents", "id", "themeProjectId")
			.all()
		for (const row of rows)
			await tx.orm.public.HcbCardGrantExportRow.where({ id: row.id }).updateFirst({ supersededAt: null })
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_SUPERSEDE_GRANT_CARD_EXPORT,
			actorEmail: null,
			actorId: null,
			metadata: {
				reason,
				restored: true,
				rows: rows.map(r => ({ amountCents: r.amountCents, projectId: r.themeProjectId })),
			},
		})
		return rows.length
	})
}
