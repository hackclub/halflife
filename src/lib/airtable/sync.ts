import { isTruthy } from "@/lib/truthy"
import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { fieldKey, YSWS_PENDING_REVIEW, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { yswsFieldsFor } from "@/lib/airtable/submission-fields"
import { deleteUnifiedRecords, deleteYswsRecord, updateYswsRecord, writeYswsRecord } from "@/lib/airtable/ysws"
import { Phase, PhaseStatus } from "@/lib/enums"
import { lockKey } from "@/lib/locks"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { isRecord } from "@/lib/unknown"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * One handed-in (themed project, phase) → one row in `YSWS Project Submission`, written at submit as "Pending Review".
 *
 * Reviewers decide on the review platform (`/reviews`), and the base reads this row, so the row is the submission as the base sees it: everything the pipeline needs goes into it here – the repo, the hours, the timelapses, the parts money, the address to ship to.
 */

/**
 * The record id this (project, phase) was last written to, or null.
 *
 * Kept in the audit row each successful write leaves (see trackSideEffect), because the table has no column of ours to find the row by. A later "removed" entry means the row was deleted on unsubmit, so the next submission starts a fresh one.
 */
export async function lastRecordId(themeProjectId: string, phase: Phase): Promise<string | null> {
	// No limit: every successful side effect logs an AIRTABLE_SYNC_SUCCESS row, and the BOM and cover syncs log ones
	// with no phase. A cap applied before the filter let 50 of those push the submission's own row out of the window,
	// after which a BOM change or a review decision silently stopped reaching the base.
	const rows = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS", targetId: themeProjectId })
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata")
		.all()
	for (const row of rows) {
		const meta = isRecord(row.metadata) ? row.metadata : null
		if (meta?.phase !== phase) continue
		if (isTruthy(meta.removed)) return null
		if (typeof meta.recordId === "string") return meta.recordId
	}
	return null
}

/**
 * The newest record id each (project, phase) was written to, folded from audit rows a caller has already read.
 *
 * `lastRecordId` answers the same question for one submission at a time, which is what the live writers need. A backfill walks every project instead, where a lookup per phase is an N+1 read over thousands of rows, so it reads all the `AIRTABLE_SYNC_SUCCESS` rows once and folds them here. The rule is the same: rows arrive newest first, and a later `removed` beats an older record id, so a submission taken back on unsubmit reads as never written rather than at a row that no longer exists.
 */
export function recordIdsFromSyncEvents(events: { targetId: string | null; metadata: unknown }[]): Map<string, string> {
	const byPhase = new Map<string, string>()
	const settled = new Set<string>()
	for (const row of events) {
		const meta = isRecord(row.metadata) ? row.metadata : null
		if (!row.targetId || typeof meta?.phase !== "string") continue
		const key = `${row.targetId}:${meta.phase}`
		// Newest first, so the first row seen for a phase is the one that stands.
		if (settled.has(key)) continue
		settled.add(key)
		if (!meta.removed && typeof meta.recordId === "string") byPhase.set(key, meta.recordId)
	}
	return byPhase
}

/**
 * Serialize the adopt-or-create decision for one (project, phase).
 *
 * The record id is only known from an audit row written after a successful write, so two callers can arrive before either row exists – the submit `after` hook and the hourly retry job, or an admin's Retry button racing either. Both read "no row yet", both find nothing to adopt, and both POST a new "Pending Review" row into the payout sink. Postgres serializes them here: the loser runs its lookup after the winner's row exists and adopts it instead of creating a second.
 *
 * An advisory xact lock releases with the transaction. The work inside is HTTP, so the transaction gets a generous timeout rather than the default 5 seconds, which would release the lock in the middle of Airtable's own retry backoff.
 */
export function withYswsWriteLock<T>(themeProjectId: string, phase: Phase, fn: () => Promise<T>): Promise<T> {
	// P8 transactions take no timeout options; the lock releases with the transaction either way.
	return db.transaction(async tx => {
		await lockKey(tx, `ysws:${themeProjectId}:${phase}`)
		return fn()
	})
}

/**
 * Write a row for a hand-in that was decided before it had one, as `Pending Review`, and return its id.
 *
 * Not its real status: the decision goes on in one write afterwards, with its note, so Loops sees one change and the maker gets one email. The caller holds the write lock and records the id.
 */
export async function createPendingRow(themeProjectId: string, phase: Phase): Promise<string | null> {
	const fields = await yswsFieldsFor(themeProjectId, phase)
	if (!fields) return null
	const pending = { ...fields, [fieldKey(YSWS_SUBMISSION.fields.reviewStatus)]: YSWS_PENDING_REVIEW }
	const written = await writeYswsRecord(pending, null, { themeProjectId })
	return "recordId" in written ? written.recordId : null
}

/**
 * Write this submission's row: a new one the first time, the same one on a re-submission, so a phase handed in twice is never two rows. The lookup and the write are one critical section, because a create that loses its response and a concurrent create are indistinguishable without it.
 */
export async function syncSubmissionToYsws(
	themeProjectId: string,
	phase: Phase,
): Promise<{ recordId: string; dropped: string[] } | { skipped: string }> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return { skipped: "sync_disabled" }
	const fields = await yswsFieldsFor(themeProjectId, phase)
	if (!fields) return { skipped: "project_not_found" }
	return withYswsWriteLock(themeProjectId, phase, async () =>
		writeYswsRecord(fields, await lastRecordId(themeProjectId, phase), { themeProjectId }),
	)
}

/**
 * Put a project's current cover on the rows it already has.
 *
 * A cover stays the maker's to change after hand-in and after a decision (see the project PATCH route), but the row was written with whatever picture the project had at the time – and that row is what reviewers and the pipeline see. Every phase that has a row gets the new attachment; a phase never handed in has none, and one taken back on unsubmit reads as none too (see `lastRecordId`).
 *
 * Only the Screenshot column is written. An approved row is not rewritten from local values here: that is the admin refresh's job, and it is theirs because it also moves the decision's columns. Clearing the cover clears the attachment, so the base does not keep showing a picture the maker has taken down.
 */
export async function syncProjectCoverToYsws(
	themeProjectId: string,
): Promise<{ updated: Phase[] } | { skipped: string }> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return { skipped: "sync_disabled" }
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("coverImageKey").first()
	if (!project) return { skipped: "project_not_found" }

	// An attachment is written as a URL Airtable fetches, so the bytes stay in R2 and the base only references them.
	const cover = publicUrlFor(project.coverImageKey)
	const screenshot = fieldKey(YSWS_SUBMISSION.fields.screenshot)
	const updated: Phase[] = []
	const failed: string[] = []
	for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
		const recordId = await lastRecordId(themeProjectId, phase)
		if (!recordId) continue
		const result = await updateYswsRecord(recordId, { [screenshot]: cover ? [{ url: cover }] : [] })
		if (result.ok) updated.push(phase)
		else failed.push(`${phase} (${result.reason})`)
	}
	// A project with no rows yet – never handed in, or everything taken back – has nothing to update, and logging that as a completed side effect would say a write happened that did not.
	if (updated.length === 0 && failed.length === 0) return { skipped: "no_row" }
	// A row deleted in the base shows up here rather than throwing on the first phase, so the other phase is still written and the audit row names both.
	if (failed.length > 0) throw new Error(`Could not update the cover on: ${failed.join(", ")}`)
	return { updated }
}

/**
 * Put a project's parts total on its design row, after its parts list changed.
 *
 * `Requested funding` is the one column the list feeds (see `yswsFieldsFor`), and it is written at hand-in only. A list edited after that, including after the design is approved, would otherwise leave the row asking for the old figure. Only the design row carries it, so only that one is written, and nothing else on the row is touched: an approved row's decision columns are the admin refresh's to move.
 *
 * The figure follows `yswsFieldsFor`: the parts total under the base payout, and $0 otherwise, so a card-grant project's row is never given a figure to pay.
 */
export async function syncProjectBomToYsws(
	themeProjectId: string,
): Promise<{ updated: Phase[] } | { skipped: string }> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return { skipped: "sync_disabled" }
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.include("bomItems", items => items.select("quantity", "unitCostUsd"))
		.first()
	if (!project) return { skipped: "project_not_found" }

	const recordId = await lastRecordId(themeProjectId, Phase.DESIGN)
	if (!recordId) return { skipped: "no_row" }
	// Payouts are card grants, so a row never shows a payable figure: requested funding is always zero.
	const result = await updateYswsRecord(recordId, {
		[fieldKey(YSWS_SUBMISSION.fields.requestedFunding)]: 0,
	})
	if (!result.ok) throw new Error(`Could not update the parts funding on the design row: ${result.reason}`)
	return { updated: [Phase.DESIGN] }
}

/** Remove a submission's row, and its unified-base twin, when it is taken back. */
export async function removeSubmissionFromYsws(
	themeProjectId: string,
	phase: Phase,
): Promise<{ deleted: boolean; unifiedDeleted: string[]; skipped?: string }> {
	const recordId = await lastRecordId(themeProjectId, phase)
	if (!recordId) return { deleted: false, skipped: "no_row", unifiedDeleted: [] }
	const local = await deleteYswsRecord(recordId)
	// Only a local deletion that did not happen is a skip, and only then is the reason reported: carrying
	// `skipped: undefined` (or the unified twin's skip, below) would suppress the `removed` tombstone for a row
	// that is in fact gone, and the stale record id would keep being written to.
	if (!local.deleted) return { deleted: false, skipped: local.skipped ?? "not_deleted", unifiedDeleted: [] }
	if (!local.unifiedRecordId) return { deleted: true, unifiedDeleted: [] }
	const unified = await deleteUnifiedRecords([local.unifiedRecordId])
	// The local row is deleted either way, so the tombstone stands even when the twin could not be removed (the
	// unified base is unconfigured, say): `lastRecordId` tracks the local row, and the leftover twin is a
	// separate, visible-in-Airtable problem rather than a reason to keep pointing writers at a deleted row.
	return { deleted: true, unifiedDeleted: unified.deleted }
}

/**
 * Submissions awaiting review whose row never made it to the table – a write that failed, or one made before this sync existed. Replayed by the retry job and listed on /admin/program.
 */
export async function findUnsyncedSubmissions(): Promise<{ themeProjectId: string; phase: Phase }[]> {
	const pending = await db.orm.public.ThemeProject.where({ deletedAt: null })
		.where(project => or(project.designStatus.eq(PhaseStatus.in_review), project.buildStatus.eq(PhaseStatus.in_review)))
		.select("buildStatus", "designStatus", "id")
		.include("submissions", submissions =>
			submissions.orderBy(submission => submission.createdAt.desc()).select("createdAt", "phase"),
		)
		.all()
	if (pending.length === 0) return []

	const synced = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.where(entry => entry.targetId.in(pending.map(p => p.id)))
		.select("createdAt", "metadata", "targetId")
		.all()

	const out: { themeProjectId: string; phase: Phase }[] = []
	for (const p of pending)
		for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
			const status = statusFor(p, phase)
			if (status !== PhaseStatus.in_review) continue
			const submittedAt = p.submissions.find(s => s.phase === phase)?.createdAt
			// Written since the latest hand-in counts; an older write was for a submission that has since been taken back and handed in again.
			const written = synced.some(s => {
				const meta = isRecord(s.metadata) ? s.metadata : null
				return (
					s.targetId === p.id
					&& meta?.phase === phase
					&& typeof meta.recordId === "string"
					&& (!submittedAt || s.createdAt >= submittedAt)
				)
			})
			if (!written) out.push({ phase, themeProjectId: p.id })
		}

	return out
}
