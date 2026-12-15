import { isTruthy } from "@/lib/truthy"
import "server-only"
import {
	type AirtableConfig,
	AirtableDeletedRecordsSchema,
	AirtableDeletedSchema,
	AirtableError,
	AirtableListSchema,
	AirtableRecordSchema,
	airtableFetch,
	chunk,
	escapeAirtableValue,
	getAirtableConfig,
	withRateLimitRetry,
} from "@/lib/airtable/client"
import { fieldKey, formulaRef, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { errorMessage } from "@/lib/api-error"
import db from "@/lib/prisma8"
import { isRecord } from "@/lib/unknown"

/**
 * Writes to the `YSWS Project Submission` table.
 *
 * Rows are addressed by their Airtable record id, which Half Life keeps from the moment it creates one (see lib/airtable/sync). The table has no column of ours to match on, and none of its own is unique per submission – Code URL is shared by every project in a monorepo – so a match-on-fields upsert would sooner or later update someone else's row.
 *
 * `typecast: false` is deliberate: with typecast on, a single-select value we did not create is silently added as a new option, so a typo in a status or a tier quietly invents one in the base.
 *
 * When no record id is known – a create whose response was lost – the write first looks for exactly one row matching the submission's identity and adopts it (see `findExistingRow`), so a retry cannot post a second copy. Anything less than exactly one match is left for a human.
 */

/** How many columns a write may shed before giving up. */
const MAX_DROPPED_FIELDS = 6

/**
 * The fields Airtable says it cannot take, from its error message: a column that does not exist, a value a column rejects, or a select option that is not defined. Airtable names the column in the first two and only the value in the third, so both are looked for.
 */
function rejectedFields(err: AirtableError, fields: { [_: string]: unknown }): string[] {
	let message = err.body
	try {
		message = errorMessage(JSON.parse(err.body), err.body)
	} catch {
		// Not JSON; search the raw text.
	}
	const byName = Object.keys(fields).filter(k => message.includes(`"${k}"`))
	if (byName.length > 0) return byName
	return Object.keys(fields).filter(k => {
		const v = fields[k]
		return (
			(typeof v === "string" && v.length > 0 && message.includes(v))
			|| (typeof v === "number" && message.includes(`"${v}"`))
		)
	})
}

/** The rows a formula matches, as one id, "ambiguous" for several, or null for none. */
async function matchRows(config: AirtableConfig, formula: string): Promise<{ id: string } | "ambiguous" | null> {
	const result = await withRateLimitRetry("findYswsSubmission", () =>
		airtableFetch(
			AirtableListSchema,
			config,
			`${YSWS_SUBMISSION.tableId}?maxRecords=3&filterByFormula=${encodeURIComponent(formula)}`,
		),
	)
	const records = result.records ?? []
	if (records.length === 0) return null
	if (records.length === 1) return { id: records[0]?.id ?? "" }
	return "ambiguous"
}

/**
 * Look for a row this submission may already have.
 *
 * The first key is Half Life's own project id plus the stage, which only this project's rows carry. Rows written before that column was filled (see scripts/backfill-airtable-half-life-id) cannot match on it, so when it finds nothing the old key is tried: the maker's email, the project name and the stage. That key can be shared by a second project with the same title, which is why the backfill matters.
 *
 * Used when the record id is unknown – a create whose response was lost can have landed without Half Life recording an id, and posting again would put a second "Pending Review" copy in front of reviewers. Returns "ambiguous" when several rows match, because adopting one and leaving the others is as wrong as adding another; a human has to look.
 */
async function findExistingRow(
	config: AirtableConfig,
	fields: { [_: string]: unknown },
): Promise<{ id: string } | "ambiguous" | null> {
	const email = fields[fieldKey(YSWS_SUBMISSION.fields.email)]
	const projectName = fields[fieldKey(YSWS_SUBMISSION.fields.projectName)]
	const stage = fields[fieldKey(YSWS_SUBMISSION.fields.stage)]
	const projectId = fields[fieldKey(YSWS_SUBMISSION.fields.halfLifeProjectId)]
	if (typeof stage !== "string" || stage.length === 0) return null

	if (typeof projectId === "string" && projectId.length > 0) {
		const byId = await matchRows(
			config,
			`AND(${formulaRef(YSWS_SUBMISSION.fields.halfLifeProjectId)}='${escapeAirtableValue(projectId)}',${formulaRef(
				YSWS_SUBMISSION.fields.stage,
			)}='${escapeAirtableValue(stage)}')`,
		)
		if (isTruthy(byId)) return byId
	}

	if (typeof email !== "string" || email.length === 0 || typeof projectName !== "string" || projectName.length === 0)
		return null

	return matchRows(
		config,
		`AND(${formulaRef(YSWS_SUBMISSION.fields.email)}='${escapeAirtableValue(email)}',${formulaRef(
			YSWS_SUBMISSION.fields.projectName,
		)}='${escapeAirtableValue(projectName)}',${formulaRef(YSWS_SUBMISSION.fields.stage)}='${escapeAirtableValue(stage)}')`,
	)
}

/**
 * The project whose sync already recorded this Airtable record id, or null.
 *
 * A record id is only ever learned from a write, and every write leaves an audit row stamped with it, so the stamp is what says which project a row belongs to. A later `removed` entry for the same id means the row was taken back and the next submission starts a new one.
 */
async function recordIdOwner(recordId: string): Promise<string | null> {
	const rows = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	for (const row of rows) {
		const meta = isRecord(row.metadata) ? row.metadata : null
		if (meta?.recordId !== recordId) continue
		if (isTruthy(meta.removed)) return null
		return row.targetId
	}
	return null
}

/**
 * Create the row, or update it when its record id is known.
 *
 * If Airtable refuses a column, the row is written without it and the column is logged: a submission reaching the table with one blank field is recoverable, and one that never arrives is not. Resolves to the record id, and the columns that had to be left out.
 */
export async function writeYswsRecord(
	fields: { [_: string]: unknown },
	recordId: string | null,
	/** The submission doing the write, so a matched row already stamped to a different project is not taken from it. */
	owner?: { themeProjectId: string },
): Promise<{ recordId: string; dropped: string[] } | { skipped: "not_configured" }> {
	const config = getAirtableConfig()
	if (!config) {
		console.warn("[airtable] not configured; skipping YSWS submission write")
		return { skipped: "not_configured" }
	}

	const send = (f: { [_: string]: unknown }, rowId: string | null) =>
		withRateLimitRetry(
			rowId ? "updateYswsSubmission" : "createYswsSubmission",
			() =>
				airtableFetch(AirtableListSchema, config, YSWS_SUBMISSION.tableId, {
					body: JSON.stringify({ records: [rowId ? { fields: f, id: rowId } : { fields: f }], typecast: false }),
					method: rowId ? "PATCH" : "POST",
				}),
			// A create is not idempotent: retrying a 5xx whose row was actually written duplicates it. The hourly retry job re-runs the whole sync instead, and finds the row (or adopts it) before posting again.
			{ retryServerErrors: rowId !== null },
		)

	const current = { ...fields }
	let id = recordId
	if (!id) {
		const existing = await findExistingRow(config, fields)
		if (existing === "ambiguous")
			throw new Error("More than one Airtable row matches this submission; resolve the duplicate before syncing")
		if (existing) {
			// The match is email + title + stage, which a second project can share. If the row is already stamped to another project, it is that project's payout row: adopting it would move the first project's row under the second, and unsubmitting the second would delete it.
			const ownerOfRecord = await recordIdOwner(existing.id)
			if (owner && ownerOfRecord && ownerOfRecord !== owner.themeProjectId)
				throw new Error(
					`Airtable row ${existing.id} already belongs to another project; resolve the duplicate before syncing`,
				)
			console.warn(`[airtable] adopting existing YSWS row ${existing.id}; the previous write left no record id`)
			;({ id } = existing)
		}
	}
	const dropped: string[] = []
	while (true)
		try {
			const result = await send(current, id)
			const [record] = result.records
			if (!record) throw new Error("Airtable write returned no record")
			return { dropped, recordId: record.id }
		} catch (err) {
			if (!(err instanceof AirtableError)) throw err
			// The row was deleted in the base since we wrote it: start a new one.
			if (id && (err.status === 404 || err.body.includes("ROW_DOES_NOT_EXIST"))) {
				console.warn(`[airtable] YSWS row ${id} is gone; creating a new one`)
				id = null
				continue
			}
			const bad = err.status === 422 ? rejectedFields(err, current) : []
			if (bad.length === 0 || dropped.length + bad.length > MAX_DROPPED_FIELDS) throw err
			console.warn(
				`[airtable] YSWS refused ${bad.map(b => `"${b}"`).join(", ")}; writing without: ${err.body.slice(0, 200)}`,
			)
			for (const b of bad) delete current[b]
			dropped.push(...bad)
		}
}

/**
 * Move one existing row on, by record id.
 *
 * The difference from `writeYswsRecord` is what a missing row means. That one adopts a match or creates, because it is the write that has to land; this one is only ever called for a row Half Life already recorded an id for, so a 404 is the row having been taken back – reported, never turned into a new row that nobody reviewed.
 *
 * Deliberately a straight PATCH rather than a copy of the drop-and-retry above: shedding a field there keeps a submission arriving, but a field Airtable refuses is one it did not write, and retrying without it would report an update that never happened. The error body names the column and value Airtable refused, which is the whole diagnosis for a status that is not an option on the column, say.
 */
export async function updateYswsRecord(
	recordId: string,
	fields: { [_: string]: unknown },
): Promise<{ ok: true } | { ok: false; reason: string }> {
	const config = getAirtableConfig()
	if (!config) return { ok: false, reason: "not_configured" }
	try {
		await withRateLimitRetry("updateYswsSubmission", () =>
			airtableFetch(AirtableListSchema, config, YSWS_SUBMISSION.tableId, {
				body: JSON.stringify({ records: [{ fields, id: recordId }], typecast: false }),
				method: "PATCH",
			}),
		)
		return { ok: true }
	} catch (err) {
		if (err instanceof AirtableError && (err.status === 404 || err.body.includes("ROW_DOES_NOT_EXIST")))
			return { ok: false, reason: "row_gone" }
		return {
			ok: false,
			reason: err instanceof AirtableError ? `${err.status}: ${err.body.slice(0, 200)}` : "unknown",
		}
	}
}

/**
 * Delete one row by record id, reporting its unified-base twin (if the pipeline has made one) so that can be removed by exact id too.
 */
export async function deleteYswsRecord(
	recordId: string,
): Promise<{ deleted: boolean; unifiedRecordId: string | null; skipped?: string }> {
	const config = getAirtableConfig()
	if (!config) return { deleted: false, skipped: "not_configured", unifiedRecordId: null }
	try {
		const row = await withRateLimitRetry("readYswsSubmission", () =>
			airtableFetch(AirtableRecordSchema, config, `${YSWS_SUBMISSION.tableId}/${encodeURIComponent(recordId)}`),
		)
		const twin = row.fields[YSWS_SUBMISSION.fields.unifiedRecordId.name]
		await withRateLimitRetry("deleteYswsSubmission", () =>
			airtableFetch(AirtableDeletedSchema, config, `${YSWS_SUBMISSION.tableId}/${encodeURIComponent(recordId)}`, {
				method: "DELETE",
			}),
		)
		return { deleted: true, unifiedRecordId: typeof twin === "string" && twin ? twin : null }
	} catch (err) {
		if (err instanceof AirtableError && (err.status === 404 || err.body.includes("ROW_DOES_NOT_EXIST")))
			return { deleted: false, skipped: "already_gone", unifiedRecordId: null }

		// A missing write grant is an ops problem, not a reason to fail the participant's unsubmit.
		if (err instanceof AirtableError && err.isPermission)
			return { deleted: false, skipped: "no_write_access", unifiedRecordId: null }

		throw err
	}
}

/** Remove rows in the shared unified base by exact record id. */
export async function deleteUnifiedRecords(
	recordIds: string[],
): Promise<{ deleted: string[]; skipped?: string; error?: string }> {
	if (recordIds.length === 0) return { deleted: [] }
	const apiKey = process.env.AIRTABLE_API_KEY
	const baseId = process.env.AIRTABLE_UNIFIED_BASE_ID
	const table = process.env.AIRTABLE_UNIFIED_APPROVED_TABLE
	if (!apiKey || !baseId || !table) return { deleted: [], skipped: "not_configured" }

	const query = recordIds.map(id => `records[]=${encodeURIComponent(id)}`).join("&")
	try {
		const result = await withRateLimitRetry("deleteUnifiedRecords", () =>
			airtableFetch(AirtableDeletedRecordsSchema, { apiKey, baseId }, `${table}?${query}`, { method: "DELETE" }),
		)
		return { deleted: result.records.map(r => r.id) }
	} catch (err) {
		if (err instanceof AirtableError && err.isPermission)
			return { deleted: [], error: err.message, skipped: "no_write_access" }

		throw err
	}
}

/** How long a confirmed unified submission stays trusted. The pipeline only ever stamps the column once, so a positive answer does not go stale quickly – a day bounds how long a hand-cleared column could hide. */
const SUBMITTED_TTL_MS = 86_400_000

/** How long a not-submitted answer stays trusted. Shorter, because the pipeline is what changes it: a row stamped a minute after the check should read submitted soon after, not next visit. */
const NOT_SUBMITTED_TTL_MS = 300_000

/**
 * Per-process cache of unified-submitted answers, by record id: when each direction stops being trusted, epoch ms.
 *
 * This read sits behind the funding stage on every signed-in page load (the store snapshot asks it per render), so an uncached check made the whole app wait on Airtable. Two maps because the directions age differently (see the TTLs); an entry is dropped when read expired, so the maps hold only ids someone asked about recently.
 */
const submittedCache = new Map<string, number>()
const notSubmittedCache = new Map<string, number>()

/**
 * Which of these YSWS rows have reached the unified base, by `Automation - First Submitted At` being non-empty.
 *
 * Half Life never writes that column – the pipeline is what puts a row in the unified base – so a non-empty value
 * is the only evidence a project is in the unified database, and card issuance is gated on it. One list per fifty
 * ids keeps the formula under the per-request limit without one request per project; the empty case is a free
 * no-op rather than a request the base would answer with an error.
 *
 * Answers are cached per record id (see above): a grant preview or funding stage read a minute ago does not ask
 * the base again, and a failed read stamps nothing, so the next caller retries the network as before.
 *
 * Null means the check could not run at all (unconfigured or unreadable): the caller decides what that costs,
 * and for grant issuance it costs the money – a project that cannot prove it is in the unified database is not
 * paid, never paid because the check had a bad day.
 */
export async function readUnifiedSubmitted(recordIds: readonly string[]): Promise<Set<string> | null> {
	const config = getAirtableConfig()
	if (!config) return null
	if (recordIds.length === 0) return new Set()

	const now = Date.now()
	const submitted = new Set<string>()
	const toAsk = new Set<string>()
	for (const id of recordIds) {
		const submittedUntil = submittedCache.get(id)
		if (submittedUntil !== undefined && submittedUntil > now) {
			submitted.add(id)
			continue
		}
		if (submittedUntil !== undefined) submittedCache.delete(id)
		const notSubmittedUntil = notSubmittedCache.get(id)
		if (notSubmittedUntil !== undefined && notSubmittedUntil > now) continue
		if (notSubmittedUntil !== undefined) notSubmittedCache.delete(id)
		toAsk.add(id)
	}
	if (toAsk.size === 0) return submitted

	const { firstSubmittedAt } = YSWS_SUBMISSION.fields
	try {
		for (const part of chunk([...toAsk], 50)) {
			const formula = `OR(${part.map(id => `RECORD_ID()='${escapeAirtableValue(id)}'`).join(",")})`
			const result = await withRateLimitRetry("readYswsUnifiedSubmitted", () =>
				airtableFetch(
					AirtableListSchema,
					config,
					`${YSWS_SUBMISSION.tableId}?maxRecords=${part.length}&fields[]=${encodeURIComponent(fieldKey(firstSubmittedAt))}&filterByFormula=${encodeURIComponent(formula)}`,
				),
			)
			for (const record of result.records ?? []) {
				const value = record.fields[firstSubmittedAt.name]
				if (typeof value === "string" && value.trim().length > 0) submitted.add(record.id)
			}
		}
	} catch (err) {
		console.error("[airtable] could not read unified submission for grant preview:", err)
		return null
	}
	for (const id of toAsk)
		if (submitted.has(id)) {
			submittedCache.set(id, now + SUBMITTED_TTL_MS)
			notSubmittedCache.delete(id)
		} else {
			notSubmittedCache.set(id, now + NOT_SUBMITTED_TTL_MS)
			submittedCache.delete(id)
		}
	return submitted
}
