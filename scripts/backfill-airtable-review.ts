import "../src/lib/auth"
import { getAirtableConfig } from "../src/lib/airtable/client"
import { columnExists } from "../src/lib/airtable/field-probe"
import { reviewerTechnicalFeaturesCell } from "../src/lib/airtable/justification"
import { currentReviewColumns } from "../src/lib/airtable/review-columns"
import { fieldKey, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { recordIdsFromSyncEvents } from "../src/lib/airtable/sync"
import { reviewStatusFor } from "../src/lib/airtable/sync-labels"
import { updateYswsRecord } from "../src/lib/airtable/ysws"
import { AuditAction, Phase, PhaseStatus, ReviewResult } from "../src/lib/enums"
import db from "../src/lib/prisma8"

/**
 * The note an Ari decision was stored with when Ari sent none. The integration is gone, but the rows it wrote still carry this sentence, so this backfill recognises it and clears it rather than mirroring it to the maker's row.
 */
function defaultFeedback(result: ReviewResult): string {
	if (result === ReviewResult.APPROVED) return "Approved by Ari."
	if (result === ReviewResult.RETURNED) return "Ari asked for changes before this can be approved."
	return "Ari rejected this submission."
}

/**
 * Fill `Loops - halfLifeReviewStatus`, `Loops - halfLifeReviewerNotes` and `Justification - Specific Technical Features` on the submission rows written before the mirror existed.
 *
 * A row is created at hand-in, as "Pending Review", and a decision reaches the base only through `mirrorReviewDecision` (lib/airtable/review-decision): the review console writes the status, the reviewer's note and their technical features onto the submission's row, and Loops emails the maker from there. Every row handled since that mirror landed carries all three columns; the rows already in the base do not, and this replays the state Postgres already holds onto them.
 *
 * The status is `reviewStatusFor` of the phase – the same mapping every write uses, so the column cannot disagree with the state it mirrors. The note is the project's standing review comment (`designReviewComments`/`buildReviewComments`), which is the string the live mirror writes for a console decision and for a reversal alike. The technical features are Ari's `review.justification.technical_features` on the standing review, written verbatim as the cell – nothing of the maker's own account is ever copied into it. Two cases need more than the comment:
 *
 * - An Ari decision that carried no note is stored as Ari's generic fallback (`defaultFeedback`), because the review row and the project page always need something to show, but the raw note was never kept. The mirror deliberately writes an empty column rather than that fallback, so the standing decision is read too and the note cleared instead of quoting a sentence the maker already read as the headline.
 *
 * - A phase still in review has no decision to quote, so its note is cleared whichever comment last touched the row. A phase still in review is never quoted for its technical features either: with no decision to stand on, the box is empty and the row keeps whatever was recorded for it.
 *
 * The record id is not kept on the project. It is on the audit row each successful write left (`AIRTABLE_SYNC_SUCCESS`, the same source `lastRecordId` reads), so each (project, phase) is written at its newest id that has not since been `removed`; a row taken back on unsubmit is reported as gone rather than quietly recreated. Rows whose columns already agree are left alone, so a second run writes nothing.
 *
 * Loops triggers off this column, so restoring a decided row can email the maker the same way a fresh decision does. Run this before the Loops workflow is switched on if nobody is to be told about a decision already made.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-review.ts [--commit]`. In production run it where `DATABASE_URL` and the Airtable secrets both point at the live base, not from a dev machine against a local Postgres.
 */

const commit = process.argv.includes("--commit")

/** The decision that still holds for a phase, as far as the note and technical-features reconstructions need it. */
interface StandingReview {
	feedback: string
	result: ReviewResult
	reviewerId: string | null
	technicalFeatures: string | null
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

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}

	const statusField = YSWS_SUBMISSION.fields.reviewStatus
	const notesField = YSWS_SUBMISSION.fields.reviewerNotes
	const featuresField = YSWS_SUBMISSION.fields.specificTechnicalFeatures
	// Probed by name, because `columnExists` reads Airtable's `UNKNOWN_FIELD_NAME` refusal; written by `fieldKey`, which is the id once the base is written by id.
	for (const field of [statusField, notesField])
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

	const targets: {
		features: string | null
		note: string
		phase: Phase
		recordId: string
		status: string
		title: string
	}[] = []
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
				status: reviewStatusFor(status),
				title: project.title,
			})
		}

	// Only rows the base disagrees with are written: a decided row that already carries status, note and the
	// reviewer's technical features is left untouched.
	const current = await currentReviewColumns(config)
	const updates: typeof targets = []
	let aligned = 0
	let gone = 0
	for (const t of targets) {
		const row = current.get(t.recordId)
		if (!row) {
			gone++
			continue
		}
		if (row.note === t.note && row.status === t.status && (t.features === null || row.features === t.features)) {
			aligned++
			continue
		}
		updates.push(t)
	}

	console.log(
		`Projects: ${projects.length}; Airtable rows: ${targets.length} (${withoutRow} phase(s) never written, ${gone} row(s) since deleted)`,
	)
	console.log(`aligned: ${aligned}, to update: ${updates.length}`)
	for (const t of updates.slice(0, 10))
		console.log(`  ${t.phase}  ${t.title}  →  ${t.status}  /  ${JSON.stringify(t.note)}`)
	if (updates.length > 10) console.log(`  …and ${updates.length - 10} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to write the review columns on these rows.")
		return
	}

	let updated = 0
	let noteFailed = 0
	let rowGone = 0
	let failed = 0
	for (const t of updates) {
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
	console.log(`updated: ${updated}, note failed: ${noteFailed}, row gone: ${rowGone}, failed: ${failed}`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	await db.close()
}
