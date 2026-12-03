import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { getAirtableConfig } from "@/lib/airtable/client"
import { type DisputeState, disputeMarkFor } from "@/lib/airtable/dispute-mark"
import { existingColumns } from "@/lib/airtable/field-probe"
import { fieldKey, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { lastRecordId } from "@/lib/airtable/sync"
import { updateYswsRecord } from "@/lib/airtable/ysws"
import { AuditAction, logAudit } from "@/lib/audit"
import type { Phase } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { parseDbTimestamp } from "@/lib/time"

/** The phase's newest dispute, or null if it has never been disputed. */
async function newestDispute(themeProjectId: string, phase: Phase): Promise<DisputeState | null> {
	const dispute = await db.orm.public.ReviewDispute.where(row =>
		row.submission.some(submission => and(submission.phase.eq(phase), submission.themeProjectId.eq(themeProjectId))),
	)
		.orderBy(row => row.createdAt.desc())
		.select("createdAt", "outcome", "resolvedAt")
		.first()
	if (!dispute) return null
	return {
		createdAt: parseDbTimestamp(dispute.createdAt),
		outcome: dispute.outcome,
		resolvedAt: dispute.resolvedAt ? parseDbTimestamp(dispute.resolvedAt) : null,
	}
}

/**
 * Put the phase's newest dispute on its Airtable row, as `Dispute - Status` and `Dispute - Raised at`.
 *
 * Called after each change that moves a dispute: the maker opens one, a reviewer closes it with the decision standing, or a reviewer sends the hand-in back. It reads the newest dispute from Postgres rather than taking the change as an argument, so a dispute on an earlier hand-in of the same phase can never overwrite the one still in play.
 *
 * Best-effort, like every mirror: the dispute is committed before this runs, so a failure is logged as `AIRTABLE_SYNC_FAILURE` and never thrown. A column the base lacks is skipped rather than failing the write for the other one. A row that has since been taken back is not a failure.
 */
export async function mirrorDisputeToYsws(themeProjectId: string, phase: Phase): Promise<void> {
	try {
		const settings = await getProgramSettings()
		if (!settings.airtableSyncEnabled) return
		const config = getAirtableConfig()
		if (!config) return
		const recordId = await lastRecordId(themeProjectId, phase)
		if (!recordId) return
		const dispute = await newestDispute(themeProjectId, phase)
		if (!dispute) return

		const { disputeRaisedAt, disputeStatus } = YSWS_SUBMISSION.fields
		const writable = await existingColumns(config, YSWS_SUBMISSION.tableId, [disputeStatus.name, disputeRaisedAt.name])
		const mark = disputeMarkFor(dispute)
		const fields: { [_: string]: unknown } = {}
		if (writable.has(disputeStatus.name)) fields[fieldKey(disputeStatus)] = mark.status
		if (writable.has(disputeRaisedAt.name)) fields[fieldKey(disputeRaisedAt)] = mark.raisedAt.toISOString()
		if (Object.keys(fields).length === 0) return

		const moved = await updateYswsRecord(recordId, fields)
		if (!moved.ok && moved.reason !== "row_gone") await recordDisputeFailure(themeProjectId, phase, moved.reason)
	} catch (err) {
		await recordDisputeFailure(themeProjectId, phase, err instanceof Error ? err.message : String(err))
	}
}

/** Log a dispute mark that did not reach the base, where an admin can see it on the audit page. */
async function recordDisputeFailure(themeProjectId: string, phase: Phase, detail: string): Promise<void> {
	console.error(`[airtable] ${themeProjectId} (${phase}) dispute mark: ${detail}`)
	await logAudit({
		action: AuditAction.AIRTABLE_SYNC_FAILURE,
		metadata: { error: detail, kind: "dispute", phase },
		targetId: themeProjectId,
		targetType: "ThemeProject",
	}).catch(() => undefined)
}
