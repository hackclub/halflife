import "../src/lib/auth"
import { getAirtableConfig } from "../src/lib/airtable/client"
import { columnExists } from "../src/lib/airtable/field-probe"
import { currentReviewColumns } from "../src/lib/airtable/review-columns"
import { fieldKey, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { recordIdsFromSyncEvents } from "../src/lib/airtable/sync"
import { reviewStatusFor, reviewStatusForResult } from "../src/lib/airtable/sync-labels"
import { updateYswsRecord } from "../src/lib/airtable/ysws"
import { AuditAction, Phase, ReviewResult } from "../src/lib/enums"
import db from "../src/lib/prisma8"

/**
 * Fill the `T1 Reviewer` and `T2 Reviewer` columns on submission rows written before the live sync did.
 *
 * Ari reviews in two passes: a reviewer decides, then an organizer confirms. Half Life only hears about the decision once it is final, but the payload names the person who made it as `review.reviewer.email`, and every decision has stored that address on its review (`SubmissionReview.reviewerEmail`) since the column landed. This replays the standing decision's address onto each row.
 *
 * Only that pass can be filled. Ari never sends the confirming organizer: a second-pass confirmation re-sends the decision under the first-pass reviewer's identity, and the organizer exists only in Ari's internal activity log, which no API here reaches.
 *
 * The address is only written when the phase's current state agrees with the standing review's result. A phase back in review, reversed by an admin, or reopened from a rejection has no review that still accounts for its status, so its column is cleared rather than left naming someone whose decision no longer stands. A standing review that predates the address column offers nothing to write, so the row is left alone rather than cleared – `reviews:backfill-identities` is what fills that review first.
 *
 * `T2 Reviewer` is the admin who approved the row at T2 and sent it to the unified database (`SubmissionReview.unifiedApprovedBy`). It is written only for a standing approval that records one. A decision that no longer stands, or one that is not an approval, clears it. A standing approval with no admin recorded is left alone: Ari's rows are sent on by hand in the base, and an approval that reached the unified database without T2 has nobody to name.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-reviewers.ts [--commit]`. Run it where `DATABASE_URL` points at the real database, not from a dev machine against a local one.
 */

const commit = process.argv.includes("--commit")

interface StandingReview {
	result: ReviewResult
	reviewerEmail: string | null
	unifiedApprovedBy: { email: string } | null
}

interface Target {
	phase: Phase
	recordId: string
	/** An address to write, "" to clear, or null when the review that stands has no address to offer. */
	reviewerEmail: string | null
	/** The same for the T2 admin. */
	t2Email: string | null
	title: string
}

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}

	const t1Field = YSWS_SUBMISSION.fields.t1Reviewer
	if (!(await columnExists(config, YSWS_SUBMISSION.tableId, t1Field.name))) {
		console.error(`Create the \`${t1Field.name}\` single-line text field on ${YSWS_SUBMISSION.tableId} first.`)
		process.exit(1)
	}
	const t2Field = YSWS_SUBMISSION.fields.t2Reviewer
	const hasT2 = await columnExists(config, YSWS_SUBMISSION.tableId, t2Field.name)
	if (!hasT2) console.warn(`No \`${t2Field.name}\` column on ${YSWS_SUBMISSION.tableId}; filling T1 only.`)

	const projects = await db.orm.public.ThemeProject.select("buildStatus", "designStatus", "id", "title").all()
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

	// Newest first, so the first review seen for a phase is the decision that stands.
	const reviews = await db.orm.public.SubmissionReview.where({ invalidated: false })
		.where(review => review.submission.some(submission => submission.themeProjectId.in(projects.map(p => p.id))))
		.orderBy(review => review.createdAt.desc())
		.select("result", "reviewerEmail")
		.include("submission", submission => submission.select("phase", "themeProjectId"))
		.include("unifiedApprovedBy", admin => admin.select("email"))
		.all()
	const standing = new Map<string, StandingReview>()
	for (const review of reviews) {
		const { submission } = review
		if (!submission) continue
		const key = `${submission.themeProjectId}:${submission.phase}`
		if (!standing.has(key)) standing.set(key, review)
	}

	const targets: Target[] = []
	let withoutRow = 0
	for (const project of projects)
		for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
			const recordId = records.get(`${project.id}:${phase}`)
			if (!recordId) {
				withoutRow++
				continue
			}
			const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
			const review = standing.get(`${project.id}:${phase}`)
			// A review only names the row's reviewer while its result is the decision the row's status describes. A review old enough to have no address leaves whatever the column holds alone, rather than clearing what a person may have filled.
			const stands = review !== undefined && reviewStatusForResult(review.result) === reviewStatusFor(status)
			const reviewerEmail = stands ? review.reviewerEmail?.trim() || null : ""
			const t2Email =
				stands && review.result === ReviewResult.APPROVED ? review.unifiedApprovedBy?.email.trim() || null : ""
			targets.push({ phase, recordId, reviewerEmail, t2Email, title: project.title })
		}

	const current = await currentReviewColumns(config)
	const t1Key = fieldKey(t1Field)
	const t2Key = fieldKey(t2Field)
	const updates: (Target & { cells: { [_: string]: string } })[] = []
	let aligned = 0
	let gone = 0
	let unknownT1 = 0
	let unknownT2 = 0
	for (const target of targets) {
		const row = current.get(target.recordId)
		if (!row) {
			gone++
			continue
		}
		const cells: { [_: string]: string } = {}
		if (target.reviewerEmail === null) unknownT1++
		else if (row.t1Reviewer !== target.reviewerEmail) cells[t1Key] = target.reviewerEmail
		if (hasT2 && target.t2Email === null) unknownT2++
		else if (hasT2 && target.t2Email !== null && row.t2Reviewer !== target.t2Email) cells[t2Key] = target.t2Email
		if (Object.keys(cells).length === 0) aligned++
		else updates.push({ ...target, cells })
	}

	console.log(
		`Projects: ${projects.length}; Airtable rows: ${targets.length} (${withoutRow} phase(s) never written, ${gone} row(s) since deleted)`,
	)
	console.log(
		`aligned: ${aligned}, to fill: ${updates.length}, left alone (no address stored): T1 ${unknownT1}, T2 ${unknownT2}`,
	)
	for (const target of updates.slice(0, 10)) {
		const t1 = t1Key in target.cells ? ` T1 → ${JSON.stringify(target.cells[t1Key])}` : ""
		const t2 = t2Key in target.cells ? ` T2 → ${JSON.stringify(target.cells[t2Key])}` : ""
		console.log(`  ${target.phase}  ${target.title} ${t1}${t2}`)
	}
	if (updates.length > 10) console.log(`  …and ${updates.length - 10} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to write the T1 and T2 Reviewer columns on these rows.")
		return
	}

	let updated = 0
	let rowGone = 0
	let failed = 0
	for (const target of updates) {
		const written = await updateYswsRecord(target.recordId, target.cells)
		if (written.ok) updated++
		else if (written.reason === "row_gone") rowGone++
		else {
			failed++
			console.error(`  ${target.phase}  ${target.title} (${target.recordId}) failed: ${written.reason}`)
		}
	}
	console.log(`updated: ${updated}, row gone: ${rowGone}, failed: ${failed}`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	await db.close()
}
