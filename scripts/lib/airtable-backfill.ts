import { type AirtableConfig, airtablePages } from "../../src/lib/airtable/client"
import { YSWS_SUBMISSION } from "../../src/lib/airtable/schema"
import { recordIdsFromSyncEvents } from "../../src/lib/airtable/sync"
import { updateYswsRecord } from "../../src/lib/airtable/ysws"
import { AuditAction } from "../../src/lib/enums"
import db from "../../src/lib/prisma8"

/**
 * The skeleton every Airtable backfill shares: page the table's cells, take the synced-row snapshot, apply the planned writes one by one, and close out.
 *
 * Only the plan in the middle is each script's own. The paging loop, the sync-event snapshot and the apply-and-count loop were copied per script and had already drifted (field-list encoding, failure wording); they live here so a fix to any of them lands everywhere.
 */

/** A cell's text, trimmed: non-string cells (empty, checkbox, number) read as blank. */
export function textCell(value: unknown): string {
	return typeof value === "string" ? value.trim() : ""
}

/**
 * Every row's given cells, keyed by record id, paged at 100 behind the rate-limit retry.
 * `keys` are Airtable field keys (see `fieldKey`); omitting them lists whole rows.
 */
export async function listTableCells(
	config: AirtableConfig,
	tableId: string,
	keys: readonly string[],
	label: string,
): Promise<Map<string, { [_: string]: unknown }>> {
	const byId = new Map<string, { [_: string]: unknown }>()
	for await (const page of airtablePages(config, tableId, { fields: keys, operation: label }))
		for (const record of page) byId.set(record.id, record.fields)
	return byId
}

/** Every YSWS submission row's given cells. The common case, with the table named for the caller. */
export function listYswsCells(
	config: AirtableConfig,
	keys: readonly string[],
	label: string,
): Promise<Map<string, { [_: string]: unknown }>> {
	return listTableCells(config, YSWS_SUBMISSION.tableId, keys, label)
}

/**
 * The synced record id per `${projectId}:${phase}`, newest sync winning.
 *
 * Scoped to `projectIds` when given (the events of other projects are not this script's business); unscoped reads every sync success there is.
 */
export async function syncedSubmissionRecords(projectIds?: readonly string[]): Promise<Map<string, string>> {
	const events = await db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_SUCCESS })
		.where(entry => (projectIds === undefined ? entry.targetId.isNotNull() : entry.targetId.in([...projectIds])))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	return recordIdsFromSyncEvents(events)
}

export interface CellUpdate {
	fields: { [_: string]: unknown }
	/** How the row is named in a failure line, e.g. `design  My project (rec123)` is the caller's `label` plus its record id appended here. */
	label: string
	recordId: string
}

/**
 * Write each planned update in order, counting landed, gone and failed; failures are named as they happen.
 *
 * Any failure also sets the process exit code: these are one-shot jobs whose only alarm is their exit
 * status, and a backfill that logged its failures but exited 0 asked to be re-run by someone who never
 * saw the log. (runBackfill preserves an exitCode set inside main.)
 */
export async function applyCellUpdates(
	updates: readonly CellUpdate[],
): Promise<{ failed: number; gone: number; updated: number }> {
	let updated = 0
	let gone = 0
	let failed = 0
	for (const update of updates) {
		const written = await updateYswsRecord(update.recordId, update.fields)
		if (written.ok) updated++
		else if (written.reason === "row_gone") gone++
		else {
			failed++
			console.error(`  ${update.label} failed: ${written.reason}`)
		}
	}
	if (failed > 0) process.exitCode = 1
	return { failed, gone, updated }
}

/**
 * The shared script tail: run, report, close the database, and exit.
 *
 * `lib/auth` leaves a handle open (the OAuth client), so the work finishing is not the process finishing; end explicitly so a scheduled job step does not sit there until its timeout.
 */
/**
 * The verify scripts' tail: run the checks, delete the scratch users either way (dependents first, so
 * reverse creation order), close the database, and exit with the code main set.
 *
 * Every scratch-using verify script spelled this out; the deletion loop and the close are the same in
 * all of them, and one (verify-pii) had already grown runBackfill's explicit exit to escape the auth
 * pool handle the others drain around.
 */
export async function runVerify(main: () => Promise<void> | void, scratchUserIds: readonly string[]): Promise<never> {
	try {
		await main()
	} catch (err) {
		console.error(err)
		process.exitCode = 1
	} finally {
		for (const id of scratchUserIds.toReversed())
			await db.orm.public.User.where({ id })
				.deleteFirst()
				.catch(() => undefined)
		await db.close()
	}
	process.exit(process.exitCode ?? 0)
}

export async function runBackfill(main: () => Promise<void> | void): Promise<never> {
	try {
		await main()
	} catch (err) {
		console.error(err)
		process.exitCode = 1
	} finally {
		await db.close()
	}
	process.exit(process.exitCode ?? 0)
}
