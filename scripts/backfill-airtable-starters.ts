import "../src/lib/auth"
import { getAirtableConfig } from "../src/lib/airtable/client"
import { columnExists } from "../src/lib/airtable/field-probe"
import { fieldKey, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { Phase } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { applyCellUpdates, runBackfill, syncedSubmissionRecords } from "./lib/airtable-backfill"

/**
 * Tick the `Starter project` checkbox on the Airtable rows written before the column existed.
 *
 * Half Life reads the flag off `starterProjectId` at write time (see `yswsFieldsFor` in lib/airtable/submission-fields), so every submission handled from now on carries it – but the rows already in the base do not. Airtable leaves a new checkbox unticked, so only the starter rows are wrong, and only those are patched here: a handful of writes rather than one per submission.
 *
 * The record id is not kept on the project. It is on the audit row each successful write left (`AIRTABLE_SYNC_SUCCESS`, the same source `lastRecordId` in lib/airtable/sync reads), so each (project, phase) is ticked at its newest id that has not since been `removed` – a row taken back on unsubmit is reported as gone rather than quietly recreated.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-starters.ts [--commit]`. In production run it where `DATABASE_URL` and the Airtable secrets both point at the live base, not from a dev machine against a local Postgres.
 */

const commit = process.argv.includes("--commit")

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}

	const field = YSWS_SUBMISSION.fields.starterProject
	if (!(await columnExists(config, YSWS_SUBMISSION.tableId, field.name))) {
		console.error(
			`The \`${field.name}\` column is not on ${YSWS_SUBMISSION.tableId}; create it in Airtable before backfilling.`,
		)
		process.exit(1)
	}

	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null })
		.where(project => project.starterProjectId.isNotNull())
		.select("id", "title")
		.all()
	if (projects.length === 0) {
		console.log("No starter projects; nothing to backfill.")
		return
	}

	const records = await syncedSubmissionRecords(projects.map(p => p.id))

	const targets: { title: string; phase: Phase; recordId: string }[] = []
	let withoutRow = 0
	for (const project of projects)
		for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
			const recordId = records.get(`${project.id}:${phase}`)
			if (recordId) targets.push({ phase, recordId, title: project.title })
			else withoutRow++
		}

	console.log(
		`Starter projects: ${projects.length}; Airtable rows to tick: ${targets.length} (${withoutRow} phase(s) never written)`,
	)
	for (const t of targets.slice(0, 10)) console.log(`  ${t.phase}  ${t.title}  →  ${t.recordId}`)
	if (targets.length > 10) console.log(`  …and ${targets.length - 10} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to tick the checkbox on these rows.")
		return
	}

	const key = fieldKey(field)
	const { failed, gone, updated } = await applyCellUpdates(
		targets.map(t => ({
			fields: { [key]: true },
			label: `${t.phase}  ${t.title} (${t.recordId})`,
			recordId: t.recordId,
		})),
	)
	console.log(`updated: ${updated}, row gone: ${gone}, failed: ${failed}`)
}

await runBackfill(main)
