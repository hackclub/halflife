import "server-only"
import { type AirtableConfig, AirtableListSchema, airtableFetch, withRateLimitRetry } from "@/lib/airtable/client"
import { columnExists } from "@/lib/airtable/field-probe"
import { fieldKey, YSWS_SUBMISSION } from "@/lib/airtable/schema"

/** A text cell, or empty when the column was not requested or the cell is blank. */
const text = (fields: { [_: string]: unknown }, key: string, present: boolean): string =>
	present && typeof fields[key] === "string" ? fields[key] : ""

/** One row's review columns as the base holds them now. Empty string where a cell is blank or the column is absent. */
export interface CurrentReviewColumns {
	disputeRaisedAt: string
	disputeStatus: string
	features: string
	note: string
	pass1Reviewer: string
	status: string
}

/**
 * Every row's current review status, note, first-pass reviewer, technical features and dispute mark, by record id.
 *
 * Airtable lists at most a page of rows per request, so the whole table is walked once. The callers compare this against what Postgres holds and write only the rows that disagree, which is why they need the table in one map rather than a request per record.
 *
 * The reviewer, technical-features and dispute columns are probed first: a base that predates any of them would refuse the whole listing over one unknown `fields[]` entry, leaving every row unreadable rather than just that column blank.
 */
export async function currentReviewColumns(config: AirtableConfig): Promise<Map<string, CurrentReviewColumns>> {
	const statusKey = fieldKey(YSWS_SUBMISSION.fields.reviewStatus)
	const notesKey = fieldKey(YSWS_SUBMISSION.fields.reviewerNotes)
	const pass1Field = YSWS_SUBMISSION.fields.pass1Reviewer
	const pass1Key = fieldKey(pass1Field)
	const featuresField = YSWS_SUBMISSION.fields.specificTechnicalFeatures
	const featuresKey = fieldKey(featuresField)
	const disputeStatusField = YSWS_SUBMISSION.fields.disputeStatus
	const disputeStatusKey = fieldKey(disputeStatusField)
	const disputeRaisedField = YSWS_SUBMISSION.fields.disputeRaisedAt
	const disputeRaisedKey = fieldKey(disputeRaisedField)
	const hasPass1 = await columnExists(config, YSWS_SUBMISSION.tableId, pass1Field.name)
	const hasFeatures = await columnExists(config, YSWS_SUBMISSION.tableId, featuresField.name)
	const hasDisputeStatus = await columnExists(config, YSWS_SUBMISSION.tableId, disputeStatusField.name)
	const hasDisputeRaised = await columnExists(config, YSWS_SUBMISSION.tableId, disputeRaisedField.name)
	const fieldsQs = [
		statusKey,
		notesKey,
		...(hasPass1 ? [pass1Key] : []),
		...(hasFeatures ? [featuresKey] : []),
		...(hasDisputeStatus ? [disputeStatusKey] : []),
		...(hasDisputeRaised ? [disputeRaisedKey] : []),
	]
		.map(key => `fields%5B%5D=${encodeURIComponent(key)}`)
		.join("&")
	const byId = new Map<string, CurrentReviewColumns>()
	let offset: string | undefined
	do {
		const page = await withRateLimitRetry("listYswsReviewColumns", () =>
			airtableFetch(
				AirtableListSchema,
				config,
				`${encodeURIComponent(YSWS_SUBMISSION.tableId)}?pageSize=100&${fieldsQs}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`,
			),
		)
		for (const record of page.records)
			byId.set(record.id, {
				disputeRaisedAt: text(record.fields, disputeRaisedKey, hasDisputeRaised),
				disputeStatus: text(record.fields, disputeStatusKey, hasDisputeStatus),
				features: text(record.fields, featuresKey, hasFeatures),
				note: text(record.fields, notesKey, true),
				pass1Reviewer: text(record.fields, pass1Key, hasPass1),
				status: text(record.fields, statusKey, true),
			})
		;({ offset } = page)
	} while (offset)
	return byId
}
