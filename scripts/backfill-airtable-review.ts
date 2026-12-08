import "../src/lib/auth"
import { getAirtableConfig } from "../src/lib/airtable/client"
import { type DisputeMark, disputeMarkFor } from "../src/lib/airtable/dispute-mark"
import { columnExists } from "../src/lib/airtable/field-probe"
import { reviewerTechnicalFeaturesCell } from "../src/lib/airtable/justification"
import { type CurrentReviewColumns, currentReviewColumns } from "../src/lib/airtable/review-columns"
import { fieldKey, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { recordIdsFromSyncEvents } from "../src/lib/airtable/sync"
import { reviewStatusFor } from "../src/lib/airtable/sync-labels"
import { updateYswsRecord } from "../src/lib/airtable/ysws"
import { AuditAction, Phase, PhaseStatus, ReviewResult } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { parseDbTimestamp } from "../src/lib/time"

/**
 * The note an Ari decision was stored with when Ari sent none. The integration is gone, but the rows it wrote still carry this sentence, so this backfill recognises it and clears it rather than mirroring it to the maker's row.
 */
function defaultFeedback(result: ReviewResult): string {
	if (result === ReviewResult.APPROVED) return "Approved by Ari."
	if (result === ReviewResult.RETURNED) return "Ari asked for changes before this can be approved."
	return "Ari rejected this submission."
}

/**
 * Fill `Loops - halfLifeReviewStatus`, `Loops - halfLifeReviewerNotes`, `Justification - Specific Technical Features` and the dispute columns (`Dispute - Status`, `Dispute - Raised at`) on the submission rows written before the mirrors existed.
 *
 * A row is created at hand-in, as "Pending Review", and a decision reaches the base only through `mirrorReviewDecision` (lib/airtable/review-decision): the review console writes the status, the reviewer's note and their technical features onto the submission's row, and Loops emails the maker from there. Every row handled since that mirror landed carries all three columns; the rows already in the base do not, and this replays the state Postgres already holds onto them.
 *
 * The status is `reviewStatusFor` of the phase – the same mapping every write uses, so the column cannot disagree with the state it mirrors. The note is the project's standing review comment (`designReviewComments`/`buildReviewComments`), which is the string the live mirror writes for a console decision and for a reversal alike. The technical features are Ari's `review.justification.technical_features` on the standing review, written verbatim as the cell – nothing of the maker's own account is ever copied into it. Two cases need more than the comment:
 *
 * - An Ari decision that carried no note is stored as Ari's generic fallback (`defaultFeedback`), because the review row and the project page always need something to show, but the raw note was never kept. The mirror deliberately writes an empty column rather than that fallback, so the standing decision is read too and the note cleared instead of quoting a sentence the maker already read as the headline.
 *
 * - A phase still in review has no decision to quote, so its note is cleared whichever comment last touched the row. A phase still in review is never quoted for its technical features either: with no decision to stand on, the box is empty and the row keeps whatever was recorded for it.
 *
 * The dispute columns carry the newest dispute on each phase, as `disputeMarkFor` reads it (see lib/airtable/dispute-sync). A phase never disputed is expected to hold both cells blank, and a cell that says otherwise is cleared. Disputes are read from Postgres, so this writes the same marker the live mirror would have written.
 *
 * The record id is not kept on the project. It is on the audit row each successful write left (`AIRTABLE_SYNC_SUCCESS`, the same source `lastRecordId` reads), so each (project, phase) is written at its newest id that has not since been `removed`; a row taken back on unsubmit is reported as gone rather than quietly recreated. Rows whose columns already agree are left alone, so a second run writes nothing.
 *
 * Loops triggers off the status column, so restoring a decided row can email the maker the same way a fresh decision does. A row is only rewritten on the review side when its review columns disagree, so a row that differs only in its dispute cells is never re-sent to Loops, and the dispute columns never email anyone. Run this before the Loops workflow is switched on if nobody is to be told about a decision already made.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-review.ts [--commit]`. In production run it where `DATABASE_URL` and the Airtable secrets both point at the live base, not from a dev machine against a local Postgres.
 *
 * `--disputes-only` writes just the dispute cells and never touches the review side, so nothing it does can send Loops an email. Use it when the review side should wait.
 *
 * `--list` prints every row that would change, not the first ten. `--no-email` limits a commit to the writes that cannot trigger a Loops email: a status moving to `Pending Review`, the note on a row that is (or becomes) `Pending Review` (the workflow sends for the three decisions, not for pending), and the non-Loops technical-features column on any row where a decision stands, whatever its status cell says. It never writes a note on a row with a decision standing, and never moves a status to a decision; those wait for a run that accepts the email.
 */

const commit = process.argv.includes("--commit")
const disputesOnly = process.argv.includes("--disputes-only")
const listAll = process.argv.includes("--list")
const noEmail = process.argv.includes("--no-email")

/** The decision that still holds for a phase, as far as the note and technical-features reconstructions need it. */
interface StandingReview {
	feedback: string
	result: ReviewResult
	reviewerId: string | null
	technicalFeatures: string | null
}

/** One row this run may write: what the base should hold for a (project, phase). */
interface BackfillTarget {
	dispute: DisputeMark | null
	features: string | null
	note: string
	phase: Phase
	recordId: string
	status: string
	title: string
}

/** A target whose row disagrees with the base on the review side, the dispute side, or both. */
interface PendingUpdate extends BackfillTarget {
	disputeAligned: boolean
	reviewAligned: boolean
}

/**
 * The note the column should hold for a phase.
 *
 * `comments` is the project's standing review comment. `standing` is the decision that still holds, if any, which the comment alone cannot identify: an Ari decision with no note is stored as the generic fallback and must read as empty, and a phase in review has no decision to quote at all (see the header).
 */
function noteFor(comments: string | null, status: PhaseStatus, standing: StandingReview | undefined): string {
	if (status === PhaseStatus.in_review) return ""
	const note = comments?.trim() ?? ""
	if (!note) return ""
	if (standing?.reviewerId === null && note === defaultFeedback(standing.result)) return ""
	return note
}

/**
 * The newest dispute on each (project, phase), as the row should show it. Newest first, so the first dispute seen for a phase is the one that stands; a phase never disputed has no entry.
 */
async function newestDisputes(projectIds: readonly string[]): Promise<Map<string, DisputeMark>> {
	const disputes = await db.orm.public.ReviewDispute.where(dispute =>
		dispute.submission.some(submission => submission.themeProjectId.in([...projectIds])),
	)
		.orderBy(dispute => dispute.createdAt.desc())
		.select("createdAt", "outcome", "resolvedAt")
		.include("submission", submission => submission.select("phase", "themeProjectId"))
		.all()
	const newest = new Map<string, DisputeMark>()
	for (const dispute of disputes) {
		const { submission } = dispute
		if (!submission) continue
		const key = `${submission.themeProjectId}:${submission.phase}`
		if (newest.has(key)) continue
		newest.set(
			key,
			disputeMarkFor({
				createdAt: parseDbTimestamp(dispute.createdAt),
				outcome: dispute.outcome,
				resolvedAt: dispute.resolvedAt ? parseDbTimestamp(dispute.resolvedAt) : null,
			}),
		)
	}
	return newest
}

/** Whether a row's dispute cells already say what the mark says. A phase never disputed expects both cells blank. */
function disputeAligned(row: CurrentReviewColumns, mark: DisputeMark | null): boolean {
	if (!mark) return row.disputeStatus === "" && row.disputeRaisedAt === ""
	return (
		row.disputeStatus === mark.status
		&& row.disputeRaisedAt !== ""
		&& new Date(row.disputeRaisedAt).getTime() === mark.raisedAt.getTime()
	)
}

/** The two dispute cells for a mark, or cleared when the phase was never disputed. */
function disputeCells(mark: DisputeMark | null): { [_: string]: unknown } {
	const { disputeRaisedAt, disputeStatus } = YSWS_SUBMISSION.fields
	return {
		[fieldKey(disputeStatus)]: mark?.status ?? null,
		[fieldKey(disputeRaisedAt)]: mark?.raisedAt.toISOString() ?? null,
	}
}

interface NoEmailResult {
	failed: number
	featuresMoved: number
	notesCleared: number
	rowGone: number
	statusesMoved: number
	unsafeSkipped: number
}

/**
 * The `--no-email` writes: a status to Pending Review, the note on a row that is (or becomes) pending, and the technical features of a decided row whose status already agrees. None of them can trigger the Loops workflow, so the maker is not emailed.
 */
async function applyNoEmailUpdates(
	updates: readonly PendingUpdate[],
	current: ReadonlyMap<string, CurrentReviewColumns>,
	keys: { featuresKey: string; notesKey: string; statusKey: string },
): Promise<NoEmailResult> {
	const result: NoEmailResult = {
		failed: 0,
		featuresMoved: 0,
		notesCleared: 0,
		rowGone: 0,
		statusesMoved: 0,
		unsafeSkipped: 0,
	}
	for (const t of updates) {
		if (t.reviewAligned) continue
		const row = current.get(t.recordId)
		const pendingTarget = t.status === YSWS_REVIEW_STATUS.pending
		const statusDiffers = row !== undefined && row.status !== t.status
		let pendingNow = row !== undefined && row.status === YSWS_REVIEW_STATUS.pending
		let wrote = false
		if (pendingTarget && statusDiffers) {
			const moved = await updateYswsRecord(t.recordId, { [keys.statusKey]: t.status })
			if (moved.ok) {
				result.statusesMoved++
				pendingNow = true
				wrote = true
			} else if (moved.reason === "row_gone") result.rowGone++
			else {
				result.failed++
				console.error(`  ${t.phase}  ${t.title} (${t.recordId}) failed: ${moved.reason}`)
			}
		}
		// Clearing the note is safe only while the row is (or has just become) Pending Review: the workflow does not send for pending.
		if (pendingTarget && pendingNow && row !== undefined && row.note !== t.note) {
			const noted = await updateYswsRecord(t.recordId, { [keys.notesKey]: t.note })
			if (noted.ok) {
				result.notesCleared++
				wrote = true
			} else if (noted.reason !== "row_gone") {
				result.failed++
				console.error(`  ${t.phase}  ${t.title} (${t.recordId}) note failed: ${noted.reason}`)
			}
		}
		if (!pendingTarget && row !== undefined && t.features !== null && row.features !== t.features) {
			const featured = await updateYswsRecord(t.recordId, { [keys.featuresKey]: t.features })
			if (featured.ok) {
				result.featuresMoved++
				wrote = true
			} else if (featured.reason !== "row_gone") {
				result.failed++
				console.error(`  ${t.phase}  ${t.title} (${t.recordId}) technical features failed: ${featured.reason}`)
			}
		}
		if (!wrote) result.unsafeSkipped++
	}
	return result
}

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}

	const statusField = YSWS_SUBMISSION.fields.reviewStatus
	const notesField = YSWS_SUBMISSION.fields.reviewerNotes
	const featuresField = YSWS_SUBMISSION.fields.specificTechnicalFeatures
	const disputeStatusField = YSWS_SUBMISSION.fields.disputeStatus
	const disputeRaisedField = YSWS_SUBMISSION.fields.disputeRaisedAt
	// Probed by name, because `columnExists` reads Airtable's `UNKNOWN_FIELD_NAME` refusal; written by `fieldKey`, which is the id once the base is written by id.
	for (const field of [statusField, notesField, disputeStatusField, disputeRaisedField])
		if (!(await columnExists(config, YSWS_SUBMISSION.tableId, field.name))) {
			console.error(
				`The \`${field.name}\` column is not on ${YSWS_SUBMISSION.tableId}; create it in Airtable before backfilling.`,
			)
			process.exit(1)
		}
	const statusKey = fieldKey(statusField)
	const notesKey = fieldKey(notesField)
	const featuresKey = fieldKey(featuresField)

	const projects = await db.orm.public.ThemeProject.select(
		"buildReviewComments",
		"buildStatus",
		"designReviewComments",
		"designStatus",
		"id",
		"title",
	).all()
	if (projects.length === 0) {
		console.log("No themed projects; nothing to backfill.")
		return
	}

	const events = await db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_SUCCESS })
		.where(entry => entry.targetId.in(projects.map(p => p.id)))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const records = recordIdsFromSyncEvents(events)
	const disputes = await newestDisputes(projects.map(p => p.id))

	// The decision that still holds per phase – the one case the comment alone cannot answer.
	const reviews = await db.orm.public.SubmissionReview.where({ invalidated: false })
		.where(review => review.submission.some(submission => submission.themeProjectId.in(projects.map(p => p.id))))
		.orderBy(review => review.createdAt.desc())
		.select("feedback", "result", "reviewerId", "technicalFeatures")
		.include("submission", submission => submission.select("phase", "themeProjectId"))
		.all()
	const standing = new Map<string, StandingReview>()
	for (const review of reviews) {
		const { submission } = review
		if (!submission) continue
		const key = `${submission.themeProjectId}:${submission.phase}`
		// Newest first, so the first review seen for a phase is the decision that stands.
		if (!standing.has(key)) standing.set(key, review)
	}

	// The latest hand-in per phase: one resolved as approved while the phase is still `in_review` is an approval held for T2, which reads `T1 Approved`.
	const latestHandIns = await db.orm.public.PhaseSubmission.where(submission =>
		submission.themeProjectId.in(projects.map(p => p.id)),
	)
		.orderBy(submission => submission.createdAt.desc())
		.select("phase", "resolvedResult", "themeProjectId")
		.all()
	const latestResult = new Map<string, ReviewResult | null>()
	for (const handIn of latestHandIns) {
		const key = `${handIn.themeProjectId}:${handIn.phase}`
		if (!latestResult.has(key)) latestResult.set(key, handIn.resolvedResult)
	}

	const targets: BackfillTarget[] = []
	let withoutRow = 0
	for (const project of projects)
		for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
			const recordId = records.get(`${project.id}:${phase}`)
			if (!recordId) {
				withoutRow++
				continue
			}
			const design = phase === Phase.DESIGN
			const status = design ? project.designStatus : project.buildStatus
			targets.push({
				dispute: disputes.get(`${project.id}:${phase}`) ?? null,
				// The column carries only the reviewer's own technical-features box once a decision stands. A phase
				// still in review has no decision to quote, so its technical-features cell is left exactly as it
				// was – nothing more was recorded for it than the maker's earlier account of the work.
				features:
					status === PhaseStatus.in_review
						? null
						: reviewerTechnicalFeaturesCell(standing.get(`${project.id}:${phase}`)?.technicalFeatures ?? null),
				note: noteFor(
					design ? project.designReviewComments : project.buildReviewComments,
					status,
					standing.get(`${project.id}:${phase}`),
				),
				phase,
				recordId,
				status: reviewStatusFor(status, latestResult.get(`${project.id}:${phase}`) === ReviewResult.APPROVED),
				title: project.title,
			})
		}

	// Only rows the base disagrees with are written: a decided row that already carries status, note, the
	// reviewer's technical features and its dispute cells is left untouched.
	const current = await currentReviewColumns(config)
	const updates: PendingUpdate[] = []
	let aligned = 0
	let gone = 0
	for (const t of targets) {
		const row = current.get(t.recordId)
		if (!row) {
			gone++
			continue
		}
		// `--disputes-only` treats the review side as settled, so no review column is written and no Loops status moves.
		const reviewAligned =
			disputesOnly
			|| (row.note === t.note && row.status === t.status && (t.features === null || row.features === t.features))
		const disputeOk = disputeAligned(row, t.dispute)
		if (reviewAligned && disputeOk) {
			aligned++
			continue
		}
		updates.push({ ...t, disputeAligned: disputeOk, reviewAligned })
	}

	console.log(
		`Projects: ${projects.length}; Airtable rows: ${targets.length} (${withoutRow} phase(s) never written, ${gone} row(s) since deleted)`,
	)
	console.log(
		`aligned: ${aligned}, to update: ${updates.length} (review columns: ${updates.filter(u => !u.reviewAligned).length}, dispute columns: ${updates.filter(u => !u.disputeAligned).length})`,
	)
	for (const t of listAll ? updates : updates.slice(0, 10)) {
		const row = current.get(t.recordId)
		// A status moving to a decision is the one write the Loops workflow sends an email for; anything else is a note or a technical-features correction.
		const emails = row !== undefined && row.status !== t.status && t.status !== YSWS_REVIEW_STATUS.pending
		console.log(
			`  ${t.phase}  ${t.title}  →  ${t.status}  /  ${JSON.stringify(t.note)}${t.disputeAligned ? "" : `  /  dispute ${t.dispute?.status ?? "(cleared)"}`}${row ? `  [was ${row.status || "(blank)"}${emails ? ", emails" : ""}]` : ""}`,
		)
	}
	if (!listAll && updates.length > 10) console.log(`  …and ${updates.length - 10} more (--list to see all)`)

	if (noEmail) {
		let safeRows = 0
		let wouldEmail = 0
		for (const t of updates) {
			const row = current.get(t.recordId)
			if (!row || t.reviewAligned) continue
			if (t.status === YSWS_REVIEW_STATUS.pending) safeRows++
			else {
				if (row.status !== t.status) wouldEmail++
				if (t.features !== null && row.features !== t.features) safeRows++
			}
		}
		console.log(
			`no-email: ${safeRows} row(s) can be written now (status to pending, pending notes, technical features); ${wouldEmail} status change(s) would email; notes on decided rows wait too`,
		)
	}

	if (!commit) {
		console.log("Dry run. Pass --commit to write these columns on these rows.")
		return
	}

	let updated = 0
	let noteFailed = 0
	let rowGone = 0
	let failed = 0
	let statusesMoved = 0
	let notesCleared = 0
	let featuresMoved = 0
	let unsafeSkipped = 0
	if (noEmail) {
		const {
			failed: noEmailFailed,
			featuresMoved: noEmailFeatures,
			notesCleared: noEmailNotes,
			rowGone: noEmailGone,
			statusesMoved: noEmailStatuses,
			unsafeSkipped: noEmailSkipped,
		} = await applyNoEmailUpdates(updates, current, { featuresKey, notesKey, statusKey })
		failed = noEmailFailed
		featuresMoved = noEmailFeatures
		notesCleared = noEmailNotes
		rowGone = noEmailGone
		statusesMoved = noEmailStatuses
		unsafeSkipped = noEmailSkipped
	}
	// The review side first, as before: a row whose status and note already agree is never written again, so a dispute-only mismatch cannot re-send Loops anything.
	else
		for (const t of updates) {
			if (t.reviewAligned) continue
			const moved = await updateYswsRecord(t.recordId, { [statusKey]: t.status })
			if (!moved.ok) {
				if (moved.reason === "row_gone") rowGone++
				else {
					failed++
					console.error(`  ${t.phase}  ${t.title} (${t.recordId}) failed: ${moved.reason}`)
				}
				continue
			}
			// A second request, like the live mirror: the status is the load-bearing column, and a notes value the base refuses must not cost it its update.
			const noted = await updateYswsRecord(t.recordId, { [notesKey]: t.note })
			if (!noted.ok && noted.reason !== "row_gone") {
				noteFailed++
				console.error(`  ${t.phase}  ${t.title} (${t.recordId}) moved but the note failed: ${noted.reason}`)
			}
			// Third, where a decision stands: the reviewer's own technical-features box, written verbatim. A phase
			// in review has no decision to quote for it and keeps exactly what was recorded.
			if (t.features !== null) {
				const featured = await updateYswsRecord(t.recordId, { [featuresKey]: t.features })
				if (!featured.ok && featured.reason !== "row_gone") {
					noteFailed++
					console.error(
						`  ${t.phase}  ${t.title} (${t.recordId}) moved but the technical features failed: ${featured.reason}`,
					)
				}
			}
			updated++
		}

	// The dispute side second, on its own request, so a refused dispute cell cannot cost a review update or the other way round.
	let disputed = 0
	let disputeFailed = 0
	for (const t of updates) {
		if (t.disputeAligned) continue
		const moved = await updateYswsRecord(t.recordId, disputeCells(t.dispute))
		if (moved.ok) disputed++
		else if (moved.reason !== "row_gone") {
			disputeFailed++
			console.error(`  ${t.phase}  ${t.title} (${t.recordId}) dispute cells failed: ${moved.reason}`)
		}
	}
	console.log(
		noEmail
			? `no-email: statuses updated: ${statusesMoved}, notes cleared: ${notesCleared}, technical features updated: ${featuresMoved}, left alone: ${unsafeSkipped}; row gone: ${rowGone}, failed: ${failed}; dispute cells: ${disputed}, dispute cells failed: ${disputeFailed}`
			: `updated: ${updated}, note failed: ${noteFailed}, row gone: ${rowGone}, failed: ${failed}; dispute cells: ${disputed}, dispute cells failed: ${disputeFailed}`,
	)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	await db.close()
}
