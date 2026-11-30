import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { PayoutSource, Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { grantCardPurpose } from "@/lib/grant-card-policy"
import { buildPreview } from "@/lib/grant-card-preview"
import { isHcbConfigured, readOrganizationBalanceCents } from "@/lib/hcb"
import { lockKey } from "@/lib/locks"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"

/**
 * Issue HCB card grants for approved designs.
 *
 * A design approval is the funding decision, the BOM is the amount, and HCB is the payer. The batch is a snapshot: later approvals wait for the next press of the button, and a project already paid by card grant or by the legacy top-up is never included again.
 */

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
