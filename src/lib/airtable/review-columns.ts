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
	status: string
	t1Reviewer: string
	t2Reviewer: string
}

/**
 * Every row's current review status, note, T1 and T2 Reviewers, technical features and dispute mark, by record id.
 *
 * Airtable lists at most a page of rows per request, so the whole table is walked once. The callers compare this against what Postgres holds and write only the rows that disagree, which is why they need the table in one map rather than a request per record.
 *
 * The reviewer, technical-features and dispute columns are probed first: a base that predates any of them would refuse the whole listing over one unknown `fields[]` entry, leaving every row unreadable rather than just that column blank.
 */
export async function currentReviewColumns(config: AirtableConfig): Promise<Map<string, CurrentReviewColumns>> {
	const statusKey = fieldKey(YSWS_SUBMISSION.fields.reviewStatus)
	const notesKey = fieldKey(YSWS_SUBMISSION.fields.reviewerNotes)
	const t1Field = YSWS_SUBMISSION.fields.t1Reviewer
	const t1Key = fieldKey(t1Field)
	const t2Field = YSWS_SUBMISSION.fields.t2Reviewer
	const t2Key = fieldKey(t2Field)
	const featuresField = YSWS_SUBMISSION.fields.specificTechnicalFeatures
	const featuresKey = fieldKey(featuresField)
	const disputeStatusField = YSWS_SUBMISSION.fields.disputeStatus
	const disputeStatusKey = fieldKey(disputeStatusField)
	const disputeRaisedField = YSWS_SUBMISSION.fields.disputeRaisedAt
	const disputeRaisedKey = fieldKey(disputeRaisedField)
	const hasT1 = await columnExists(config, YSWS_SUBMISSION.tableId, t1Field.name)
	const hasT2 = await columnExists(config, YSWS_SUBMISSION.tableId, t2Field.name)
	const hasFeatures = await columnExists(config, YSWS_SUBMISSION.tableId, featuresField.name)
	const hasDisputeStatus = await columnExists(config, YSWS_SUBMISSION.tableId, disputeStatusField.name)
	const hasDisputeRaised = await columnExists(config, YSWS_SUBMISSION.tableId, disputeRaisedField.name)
	const fieldsQs = [
		statusKey,
		notesKey,
		...(hasT1 ? [t1Key] : []),
		...(hasT2 ? [t2Key] : []),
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
				status: text(record.fields, statusKey, true),
				t1Reviewer: text(record.fields, t1Key, hasT1),
				t2Reviewer: text(record.fields, t2Key, hasT2),
			})
		;({ offset } = page)
	} while (offset)
	return byId
}
