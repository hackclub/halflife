import "../src/lib/auth"
import { getAirtableConfig } from "../src/lib/airtable/client"
import { columnExists } from "../src/lib/airtable/field-probe"
import { additionalJustificationCell } from "../src/lib/airtable/justification"
import { fieldKey, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { appBaseUrl, projectUrl } from "../src/lib/app-url"
import { Phase } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { applyCellUpdates, listYswsCells, runBackfill, syncedSubmissionRecords } from "./lib/airtable-backfill"

/**
 * Add a link to the project on Half Life to `Justification - Additional Justification` on the submission rows written before the link was synced.
 *
 * Every write of that column now ends with `Project on Half Life: <url>` (see `additionalJustificationCell` in lib/airtable/justification), but rows already in the base hold only the reviewer's "Justification notes", or nothing. This appends the link after whatever the cell holds, so a note is kept as it is, and it leaves a row alone once the link is there, so a second run writes nothing.
 *
 * The link is the project's page for both phases, so a design row and a build row carry the same one. It is built from the public origin of the deployment this runs against, and the script refuses to run without one: a link that starts at `/` is no link at all.
 *
 * The record id is not kept on the project. It is on the audit row each successful write left (`AIRTABLE_SYNC_SUCCESS`, the same source `lastRecordId` reads), so each (project, phase) is written at its newest id that has not since been `removed`; a row taken back on unsubmit is reported as gone rather than quietly recreated.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-project-link.ts [--commit]`. In production run it where `DATABASE_URL`, the Airtable secrets and the public app URL all point at the live deployment, not from a dev machine against a local Postgres.
 */

const commit = process.argv.includes("--commit")

/** A string cell, or "" when Airtable has nothing there. */
const text = (value: unknown): string => (typeof value === "string" ? value : "")

/** Every row's current `Additional Justification` cell, by record id. */
async function currentCells(
	config: NonNullable<ReturnType<typeof getAirtableConfig>>,
	fieldName: string,
): Promise<Map<string, string>> {
	const fallbackKey = YSWS_SUBMISSION.fields.additionalJustification.id
	const rows = await listYswsCells(config, [...new Set([fieldName, fallbackKey])], "listYswsProjectLink")
	const byId = new Map<string, string>()
	for (const [id, fields] of rows) byId.set(id, text(fields[fieldName] ?? fields[fallbackKey]))
	return byId
}

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}

	const field = YSWS_SUBMISSION.fields.additionalJustification
	// Probed by name, because `columnExists` reads Airtable's `UNKNOWN_FIELD_NAME` refusal; written by `fieldKey`, which is the id once the base is written by id.
	if (!(await columnExists(config, YSWS_SUBMISSION.tableId, field.name))) {
		console.error(
			`The \`${field.name}\` column is not on ${YSWS_SUBMISSION.tableId}; create it in Airtable before backfilling.`,
		)
		process.exit(1)
	}
	const key = fieldKey(field)

	const projects = await db.orm.public.ThemeProject.select("id", "title").all()
	if (projects.length === 0) {
		console.log("No themed projects; nothing to backfill.")
		return
	}

	// A link to nowhere is worse than no link, so a deployment without a public origin stops here rather than writing `/projects/…`.
	if (!appBaseUrl()) {
		console.error(
			"Set NEXT_PUBLIC_APP_URL (or BETTER_AUTH_URL) to the public origin before backfilling the project link",
		)
		process.exit(1)
	}

	const records = await syncedSubmissionRecords(projects.map(p => p.id))

	const targets: { phase: Phase; recordId: string; title: string; url: string }[] = []
	let withoutRow = 0
	for (const project of projects)
		for (const phase of [Phase.DESIGN, Phase.BUILD] as const) {
			const recordId = records.get(`${project.id}:${phase}`)
			if (!recordId) {
				withoutRow++
				continue
			}
			targets.push({ phase, recordId, title: project.title, url: projectUrl(project.id) })
		}

	// Only rows the base disagrees with are written: a cell that already names this project is left untouched.
	const current = await currentCells(config, field.name)
	const updates: { cell: string; phase: Phase; recordId: string; title: string }[] = []
	let aligned = 0
	let gone = 0
	for (const target of targets) {
		const have = current.get(target.recordId)
		if (have === undefined) {
			gone++
			continue
		}
		if (have.includes(target.url)) {
			aligned++
			continue
		}
		updates.push({
			cell: additionalJustificationCell(have, target.url),
			phase: target.phase,
			recordId: target.recordId,
			title: target.title,
		})
	}

	console.log(
		`Projects: ${projects.length}; Airtable rows: ${targets.length} (${withoutRow} phase(s) never written, ${gone} row(s) since deleted)`,
	)
	console.log(`aligned: ${aligned}, to update: ${updates.length}`)
	for (const update of updates.slice(0, 10)) console.log(`  ${update.phase}  ${update.title}`)
	if (updates.length > 10) console.log(`  …and ${updates.length - 10} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to add the project link to these rows.")
		return
	}

	const {
		failed,
		gone: rowGone,
		updated,
	} = await applyCellUpdates(
		updates.map(update => ({
			fields: { [key]: update.cell },
			label: `${update.phase}  ${update.title} (${update.recordId})`,
			recordId: update.recordId,
		})),
	)
	console.log(`updated: ${updated}, row gone: ${rowGone}, failed: ${failed}`)
}

await runBackfill(main)
