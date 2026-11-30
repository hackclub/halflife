import "server-only"
import { cachedAirtableWalk } from "@/lib/airtable/cache"
import {
	type AirtableConfig,
	AirtableListSchema,
	type AirtableRecord,
	AirtableRecordSchema,
	AirtableUpsertSchema,
	airtableFetch,
	escapeAirtableValue,
	getAirtableConfig,
	withRateLimitRetry,
} from "@/lib/airtable/client"
import { existingColumns } from "@/lib/airtable/field-probe"
import { recordDirectSignup } from "@/lib/airtable/rsvp"
import { fieldKey, formulaRef, RSVP, RSVP_TABLE_ID } from "@/lib/airtable/schema"
import { isWithinFirstDay, type NpsSummary, summariseNps } from "@/lib/nps"
import db from "@/lib/prisma8"
import type { NpsTextsSubmit } from "@/lib/schemas/nps"
import { parseDbTimestamp } from "@/lib/time"

/** The score column, as the table names it. */
const scoreColumn = () => fieldKey(RSVP.fields.howLikelyRecommend)

/** The three text columns, as the table names them. */
const textColumns = () => [
	fieldKey(RSVP.fields.howDoingWell),
	fieldKey(RSVP.fields.howImprove),
	fieldKey(RSVP.fields.howHear),
]

/** The four NPS columns, as the table names them. */
const npsColumns = () => [scoreColumn(), ...textColumns()]

const fieldsQs = (cols: readonly string[]) => cols.map(c => `fields%5B%5D=${encodeURIComponent(c)}`).join("&")

/** Airtable's page size, and the walk's memory bound. */
const PAGE_SIZE = 100

/**
 * The programme's current Net Promoter Score.
 *
 * Read from the same Signups rows the dashboard prompt writes to, listening only to those holding a score so the walk is over the answers rather than the whole mailing list. Every answer counts once, and the score is calculated by `summariseNps`.
 *
 * Null means "cannot answer" rather than "nobody has answered": a base without the score column, or an Airtable that is unconfigured or unreachable. That distinction is why the walk does not throw – a broken read should leave the panel saying it is unavailable, not take the overview down with it.
 *
 * Cached for a minute by `cachedAirtableWalk`, so opening the overview repeatedly does not walk the list on every load. The prompt's own answer is written immediately; this is the programme-wide reading that trails it by at most that cache window.
 */
export const getProgrammeNps = cachedAirtableWalk(walkNpsScores)

async function walkNpsScores(config: AirtableConfig): Promise<NpsSummary | null> {
	const scoreField = scoreColumn()
	// `filterByFormula` cannot use field ids, unlike the `fields[]` narrowing above.
	const scoreRef = formulaRef(RSVP.fields.howLikelyRecommend)
	try {
		const writable = await existingColumns(config, RSVP_TABLE_ID, [scoreField])
		if (!writable.has(scoreField)) return null

		const scores: number[] = []
		let offset: string | undefined
		do {
			const query = `pageSize=${PAGE_SIZE}&${fieldsQs([scoreField])}&filterByFormula=${encodeURIComponent(
				`NOT(${scoreRef} = BLANK())`,
			)}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`
			const page = await withRateLimitRetry("getProgrammeNps", () =>
				airtableFetch(AirtableListSchema, config, `${encodeURIComponent(RSVP_TABLE_ID)}?${query}`),
			)
			for (const record of page.records) {
				// The API keys `fields` by column name unless `returnFieldsByFieldId` is asked for, and this walk never asks; reading the id as a fallback keeps it working if that ever changes.
				const score =
					record.fields[RSVP.fields.howLikelyRecommend.name] ?? record.fields[RSVP.fields.howLikelyRecommend.id]
				if (typeof score === "number") scores.push(score)
			}
			;({ offset } = page)
		} while (offset)
		return summariseNps(scores)
	} catch (err) {
		console.warn("[nps] could not read the programme's scores:", err)
		return null
	}
}

async function userEmail(userId: string): Promise<string | null> {
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("email").first()
	return user?.email?.trim().toLowerCase() || null
}

/**
 * The caller's row in the Signups table, by the same keys the Loops sync joins on: the drained record id first (exact, no scan), then `Half-Life User ID`, then the email address. A row the drain recorded is addressed directly, so someone whose landing address differs from their account address is still found.
 */
export async function findSignupRecord(userId: string): Promise<AirtableRecord | null> {
	const config = getAirtableConfig()
	if (!config) return null
	const cols = npsColumns()
	// Ask only for columns the base has. Airtable refuses the whole request with 422 UNKNOWN_FIELD_NAME when a
	// `fields[]` names one it does not, which is the state `readNpsState` already knows how to degrade around.
	const writable = await existingColumns(config, RSVP_TABLE_ID, cols)
	const qs = fieldsQs(cols.filter(column => writable.has(column)))

	const buf = await db.orm.public.RsvpBuffer.where({ userId }).select("airtableRecordId").first()
	const recordId = buf?.airtableRecordId
	if (recordId)
		try {
			return await withRateLimitRetry("readNpsSignup", () =>
				airtableFetch(
					AirtableRecordSchema,
					config,
					`${encodeURIComponent(RSVP_TABLE_ID)}/${encodeURIComponent(recordId)}?${qs}`,
				),
			)
		} catch {
			// The recorded row is gone from the base; fall through to the filtered lookups.
		}

	const byUserId = await withRateLimitRetry("findNpsSignupById", () =>
		airtableFetch(
			AirtableListSchema,
			config,
			`${encodeURIComponent(RSVP_TABLE_ID)}?maxRecords=1&filterByFormula=${encodeURIComponent(`{${RSVP.fields.userId.name}}='${escapeAirtableValue(userId)}'`)}&${qs}`,
		),
	)
	if (byUserId.records[0]) return byUserId.records[0]

	const email = await userEmail(userId)
	if (!email) return null
	const byEmail = await withRateLimitRetry("findNpsSignupByEmail", () =>
		airtableFetch(
			AirtableListSchema,
			config,
			`${encodeURIComponent(RSVP_TABLE_ID)}?maxRecords=1&filterByFormula=${encodeURIComponent(`LOWER({${RSVP.fields.email.name}})='${escapeAirtableValue(email)}'`)}&${qs}`,
		),
	)
	return byEmail.records[0] ?? null
}

export type NpsState = { score: number | null; textsDone: boolean } | { skipped: string }

/** Whether the answered text is anything at all: whitespace alone is not feedback. */
const hasText = (value: unknown): boolean => typeof value === "string" && value.trim().length > 0

/** Whether the account is still inside its first day, when the prompt is held back. A missing account is not new, so the rest of the read decides. */
async function joinedWithinDay(userId: string): Promise<boolean> {
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("createdAt").first()
	return user ? isWithinFirstDay(parseDbTimestamp(user.createdAt), new Date()) : false
}

/**
 * Where the caller stands in the two-step flow. The score gates the dashboard, and the texts keep the follow-up modal up until at least one of them is saved. A row holding a score number – 0 counts – has answered the first step, and a row holding any text has answered the second. Skipped rather than blocking when Airtable is unconfigured or the base predates the columns, so a half-built base never parks anyone behind a form that cannot save – and a base without the text columns reads the second step as done, so nobody is asked for answers that cannot be stored.
 *
 * An account that joined less than a day ago is skipped too, so a new sign-up is not asked for a score before they have had a chance to use the site. The prompt comes up on a later visit once the day has passed.
 */
export async function readNpsState(userId: string): Promise<NpsState> {
	if (await joinedWithinDay(userId)) return { skipped: "new_account" }
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	const writable = await existingColumns(config, RSVP_TABLE_ID, npsColumns())
	if (!writable.has(scoreColumn())) return { skipped: "no_column" }
	const textsWritable = textColumns().some(c => writable.has(c))
	const row = await findSignupRecord(userId)
	if (!row) return { score: null, textsDone: !textsWritable }
	const score = row.fields[scoreColumn()]
	return {
		score: typeof score === "number" ? score : null,
		textsDone: !textsWritable || textColumns().some(c => hasText(row.fields[c])),
	}
}

/**
 * PATCH the caller's Signups row, creating it keyed on the account email when they have no landing row, so someone without one is still unblocked by answering. Only columns the table actually has are sent, and the buffer remembers a row this creates for the record-id join.
 */
async function patchSignupRow(
	userId: string,
	fields: { [_: string]: unknown },
	operation: string,
): Promise<{ updated: boolean } | { skipped: string }> {
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	if (Object.keys(fields).length === 0) return { skipped: "no_column" }

	const row = await findSignupRecord(userId)
	if (row) {
		await withRateLimitRetry(operation, () =>
			airtableFetch(AirtableListSchema, config, encodeURIComponent(RSVP_TABLE_ID), {
				body: JSON.stringify({ records: [{ fields, id: row.id }], typecast: false }),
				method: "PATCH",
			}),
		)
		return { updated: true }
	}

	const email = await userEmail(userId)
	if (!email) return { skipped: "no_user" }
	const created = await withRateLimitRetry(
		`${operation}Create`,
		() =>
			airtableFetch(AirtableUpsertSchema, config, encodeURIComponent(RSVP_TABLE_ID), {
				body: JSON.stringify({
					performUpsert: { fieldsToMergeOn: [fieldKey(RSVP.fields.email)] },
					records: [{ fields: { ...fields, [fieldKey(RSVP.fields.email)]: email } }],
					typecast: false,
				}),
				method: "PATCH",
			}),
		{ retryServerErrors: false },
	)
	const recordId = created.records[0]?.id
	if (recordId) await recordDirectSignup({ email, recordId, userId })
	return { updated: true }
}

/** Save the score – the blocking first step. */
export async function writeNpsScore(
	userId: string,
	score: number,
): Promise<{ updated: boolean } | { skipped: string }> {
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	const writable = await existingColumns(config, RSVP_TABLE_ID, [scoreColumn()])
	if (!writable.has(scoreColumn())) return { skipped: "no_column" }
	return patchSignupRow(userId, { [scoreColumn()]: score }, "updateNpsScore")
}

/**
 * Save the follow-up texts and any revised score. Blank answers are dropped before the write, so an all-empty submit is a successful no-op; the form requires at least one answer, but the endpoint itself still accepts an empty body.
 */
export async function writeNpsTexts(
	userId: string,
	values: NpsTextsSubmit,
): Promise<{ updated: boolean } | { skipped: string }> {
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	const columns = values.howLikelyRecommend === undefined ? textColumns() : [...textColumns(), scoreColumn()]
	const writable = await existingColumns(config, RSVP_TABLE_ID, columns)
	const fields: { [_: string]: unknown } = {
		[fieldKey(RSVP.fields.howDoingWell)]: values.howDoingWell?.trim() ? values.howDoingWell.trim() : undefined,
		[fieldKey(RSVP.fields.howHear)]: values.howHear?.trim() ? values.howHear.trim() : undefined,
		[fieldKey(RSVP.fields.howImprove)]: values.howImprove?.trim() ? values.howImprove.trim() : undefined,
		...(values.howLikelyRecommend === undefined ? {} : { [scoreColumn()]: values.howLikelyRecommend }),
	}
	if (values.howLikelyRecommend !== undefined && !writable.has(scoreColumn())) return { skipped: "no_column" }
	for (const key of Object.keys(fields)) if (fields[key] === undefined || !writable.has(key)) delete fields[key]
	if (Object.keys(fields).length === 0) return { updated: true }
	return patchSignupRow(userId, fields, "updateNpsTexts")
}
