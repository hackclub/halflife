import "server-only"
import { noteAddressGap, readAddressSnapshot } from "@/lib/airtable/address"
import {
	type AirtableConfig,
	type AirtableRecord,
	AirtableRecordSchema,
	airtableFetch,
	getAirtableConfig,
	withRateLimitRetry,
} from "@/lib/airtable/client"
import { deflationFor, deflationJustification, deflationReasonText, numberCell } from "@/lib/airtable/deflation"
import { existingColumns } from "@/lib/airtable/field-probe"
import {
	additionalJustificationCell,
	alternateTrackingJustification,
	reviewerTechnicalFeaturesCell,
} from "@/lib/airtable/justification"
import { fieldKey, LOOPS_REVIEW_OVERRIDE, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { lastRecordId, withYswsWriteLock } from "@/lib/airtable/sync"
import { reviewOverrideValues } from "@/lib/airtable/sync-labels"
import { updateYswsRecord } from "@/lib/airtable/ysws"
import { projectUrl } from "@/lib/app-url"
import { AuditAction, logAudit } from "@/lib/audit"
import { projectDisplayTitle, scheduledWeekFor } from "@/lib/config/program"
import { Phase } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import { countsTowardJournalHours, finiteHours } from "@/lib/hours-rollup"
import { round2 } from "@/lib/money"
import type { DecryptedAddress } from "@/lib/pii"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { isRecord } from "@/lib/unknown"

/** The cells the decision mirror needs from a submission's row. */
interface ReviewRowValues {
	hackatimeId: string
	hackatimeProjects: string
	lapseLinks: string
	overrideJustification: string
	selfReportedHours: number | null
}

/** A text cell, trimmed: Airtable omits an empty one entirely and may hand a formula back as text. */
const textCell = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/**
 * The row cells a decision needs, read once so deflation and alternate tracking share a request.
 *
 * The whole row is read, not a field list: `fields[]` exists on list-records only, and Airtable refuses a get-record that names it with a 422 rather than ignoring the parameter.
 *
 * A read that fails returns null rather than throwing. Nothing here can then say whether a row was deflated or what its tracking columns hold, so the status and note are still written and the extra columns are left as they were.
 */
async function readReviewRow(config: AirtableConfig, recordId: string): Promise<ReviewRowValues | null> {
	const { hackatimeId, hackatimeProjects, hoursSelfReported, lapseLinks, overrideHoursSpentJustification } =
		YSWS_SUBMISSION.fields
	let row: AirtableRecord
	try {
		row = await withRateLimitRetry("readYswsReviewRow", () =>
			airtableFetch(
				AirtableRecordSchema,
				config,
				`${encodeURIComponent(YSWS_SUBMISSION.tableId)}/${encodeURIComponent(recordId)}`,
			),
		)
	} catch (err) {
		console.error(
			`[airtable] could not read YSWS row ${recordId}; leaving the deflation, alternate-tracking and specific-features columns alone:`,
			err,
		)
		return null
	}
	const cell = (field: { id: string; name: string }) => row.fields[fieldKey(field)]
	return {
		hackatimeId: textCell(cell(hackatimeId)),
		hackatimeProjects: textCell(cell(hackatimeProjects)),
		lapseLinks: textCell(cell(lapseLinks)),
		overrideJustification: textCell(cell(overrideHoursSpentJustification)),
		selfReportedHours: numberCell(cell(hoursSelfReported)),
	}
}

/**
 * The hours-override and deflation-justification columns for a decision.
 *
 * `Optional - Override Hours Spent` holds the hours for approved rows, so it must never be blank: when a review cut the claimed total, it holds the approved hours; otherwise it holds the claimed (self-reported) hours from the row. The claimed figure comes from the row rather than being recomputed here, because it is the number the base already shows and recomputing it from local hours would drift from the base whenever Hackatime's cache or an entry approval has moved since hand-in.
 *
 * `Justification - Deflation Justification` is only written when hours were cut. `reason` is the reviewer's justification for the cut – the deflation reason when it carried one, else the review's internal note – and never the note to the maker, which has its own column and is quoted in the email.
 *
 * An approved row whose frozen hours are missing is left alone: nothing here can say what figure to put. A non-approved row is cleared, because an override that outlived its approval would keep paying hours nobody is standing behind.
 */
function deflationColumns(
	project: { approvedHours: number | null; designApprovedHours: number | null },
	phase: Phase,
	status: string,
	reason: string | null,
	row: ReviewRowValues | null,
): { [_: string]: unknown } {
	const { deflationJustification: justificationField, overrideHoursSpent } = YSWS_SUBMISSION.fields
	const overrideKey = fieldKey(overrideHoursSpent)
	const justificationKey = fieldKey(justificationField)
	const clear = { [overrideKey]: null, [justificationKey]: "" }
	if (status !== YSWS_REVIEW_STATUS.approved) return clear
	// The row could not be read, so nothing here can say what figure to write.
	if (!row) return {}

	const approved = phase === Phase.DESIGN ? project.designApprovedHours : project.approvedHours
	if (approved === null) return {}

	const deflation = deflationFor(approved, row.selfReportedHours)
	if (deflation)
		return {
			[overrideKey]: deflation.approvedHours,
			[justificationKey]: deflationJustification(deflation, reason),
		}
	const claimed = row.selfReportedHours ?? round2(approved)
	return { [overrideKey]: claimed, [justificationKey]: "" }
}

/**
 * The `Justification - Alternate Tracking Method` text an approval writes: empty when the row has Hackatime or Lapse evidence, else the devlog entries the hours rest on.
 *
 * Only an approval writes it: it is the justification of hours that were paid, and an earlier review's method should not be erased by a return, a reopen or a reset that has nothing new to say. When the row has since gained Hackatime or Lapse evidence the column is cleared, because the alternate method it described is no longer the one the hours rest on. The reviewer's reasoning is not put here: it says what the work is, not how the hours were tracked, and belongs in the specific-features and additional-justification columns instead.
 */
async function approvalAlternateTracking(themeProjectId: string, phase: Phase, row: ReviewRowValues): Promise<string> {
	if ([row.hackatimeId, row.hackatimeProjects, row.lapseLinks].some(value => value !== "")) return ""
	const sessions = await db.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
		.select("hoursClaimed", "hoursSource")
		.all()
	const manual = sessions.filter(s => countsTowardJournalHours(s))
	return alternateTrackingJustification({
		claimedHours: row.selfReportedHours ?? round2(manual.reduce((sum, s) => sum + finiteHours(s.hoursClaimed), 0)),
		entryCount: manual.length,
	})
}

/** The six shipping-address cells, keyed as the row writes them. */
function addressCells(pii: DecryptedAddress): { [_: string]: string } {
	const { addressLine1, addressLine2, city, country, state, zip } = YSWS_SUBMISSION.fields
	return {
		[fieldKey(addressLine1)]: pii.line1 ?? "",
		[fieldKey(addressLine2)]: pii.line2 ?? "",
		[fieldKey(city)]: pii.city ?? "",
		[fieldKey(country)]: pii.country ?? "",
		[fieldKey(state)]: pii.state ?? "",
		[fieldKey(zip)]: pii.zip ?? "",
	}
}

/** Whether a website approval of this phase ever wrote its account to the row, so the column is Half Life's to clear. */
async function wroteOverrideJustification(themeProjectId: string, phase: Phase): Promise<boolean> {
	const submissions = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId }).select("id").all()
	if (submissions.length === 0) return false
	const written = await db.orm.public.SubmissionReview.where(review =>
		review.submissionId.in(submissions.map(submission => submission.id)),
	)
		.where(review => review.justification.isNotNull())
		.select("id")
		.first()
	return written !== null
}

/**
 * Move a submission's row on to the decision just made: the status Loops triggers on, the reviewer's note the email quotes, and the project and week that decision is about.
 *
 * The email-tools poller only forwards a `Loops - …` field when the value on that row changed. The row's `Loops - halfLifeProjectName` and `Loops - halfLifeProjectWeek` are written at submit and never change on a decision, so the poller never re-sends them; the contact keeps whatever was submitted most recently. The `Loops - Override - …` columns are separate fields, so writing them here is a change the poller forwards, and email-tools maps them onto the same contact property with its override strategy. The status trigger and the project it names then arrive in one contact update.
 *
 * Half Life writes the row as "Pending Review", and without this a decision would leave the status there forever and the note would never be written (see YSWS_REVIEW_STATUS in lib/airtable/schema).
 *
 * Best-effort, and only ever after the fact: the review is already committed in Postgres by the time this runs, so a base that is briefly unreachable must not throw and turn an already-committed decision into a 5xx. No row is not a failure either – a submission written before this sync existed has no record id, and one taken back has none any more.
 *
 * The status, note, first-pass reviewer, overrides, deflation, alternate-tracking and specific-features values are written together in the ordinary case. If that request is refused, the fallback keeps the status load-bearing: status + overrides + hours, then status alone, then the note and the reviewer. Each failure is named.
 *
 * `reviewerEmail` is the reviewer who made the decision. Omitting it leaves the column alone; passing null clears it for a decision that no longer stands.
 *
 * `overrideJustification` is a website approval's account in Fabricate's format (see lib/review-platform/justification), written to `Optional - Override Hours Spent Justification`, which the pipeline sends in place of every `Justification - …` column. Undefined leaves the column alone – every Ari decision, so its row keeps the formula – except that a status other than approved clears text a website approval wrote there, since that approval no longer stands.
 *
 * `deflationReason` is the reviewer's own account of why they approved fewer hours than the row claims. It is preferred for `Justification - Deflation Justification`; without it that column falls back to the review's internal reason. The maker-facing note is never used there – it is written to `Loops - halfLifeReviewerNotes` and emailed, and it says nothing about the cut.
 *
 * The review's internal reason is also written to `Justification - Additional Justification`, which is the column for the reviewer's "Justification notes" note, with a link to the project after it (see `additionalJustificationCell`). `justificationNotes` is that note; undefined leaves the column alone (an older caller), null clears the note for a decision that no longer stands and leaves the link.
 *
 * The reviewer's technical features come from the standing review (`SubmissionReview.technicalFeatures`). `Justification - Specific Technical Features` carries those words and nothing else – a decision overwrites whatever an earlier account or journal text put there, and a decision made without them writes an empty cell. A refresh never re-adds the maker's account.
 */
export function syncReviewDecisionToYsws(...decision: DecisionWrite): Promise<DecisionWritten> {
	// The same lock the hand-in write and the replay take, so a replay that read the state before this decision cannot land after it.
	return withYswsWriteLock(decision[0], decision[1], () => writeReviewDecision(decision))
}

export type DecisionWrite = [
	themeProjectId: string,
	phase: Phase,
	status: string,
	note: string | null,
	reviewerEmail?: string | null,
	deflationReason?: string | null,
	justificationNotes?: string | null,
	overrideJustification?: string | null,
]

export interface DecisionWritten {
	noteFailed?: string
	reason?: string
	reviewerFailed?: string
	updated: boolean
}

/** Asked just before a row is written, for a caller whose decision was read before the slow work of building it. False writes nothing. */
export type StillStands = () => Promise<boolean>

const SUPERSEDED: DecisionWritten = { reason: "superseded", updated: false }

/** `syncReviewDecisionToYsws` for a caller already holding the write lock. */
export async function writeReviewDecision(
	[
		themeProjectId,
		phase,
		status,
		note,
		reviewerEmail,
		deflationReason,
		justificationNotes,
		overrideJustification,
	]: DecisionWrite,
	stillStands?: StillStands,
): Promise<DecisionWritten> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return { reason: "sync_disabled", updated: false }
	// The id lives in the audit row each successful write left (see lastRecordId), not in a column of ours.
	const recordId = await lastRecordId(themeProjectId, phase)
	if (!recordId) return { reason: "no_row", updated: false }

	const {
		additionalJustification,
		alternateTracking: alternateTrackingField,
		deflationJustification: deflationField,
		overrideHoursSpent,
		overrideHoursSpentJustification,
		reviewStatus,
		reviewerNotes,
		specificTechnicalFeatures: specificFeaturesField,
		t1Reviewer,
		t2Reviewer,
	} = YSWS_SUBMISSION.fields
	const statusField = { [fieldKey(reviewStatus)]: status }
	const noteField = { [fieldKey(reviewerNotes)]: note ?? "" }
	// Undefined leaves the column alone, for a caller that only knows about the status (the older review backfill). Null clears it, for a decision that no longer stands.
	const reviewerField = reviewerEmail === undefined ? null : { [fieldKey(t1Reviewer)]: reviewerEmail ?? "" }
	// A new decision has not been through T2 yet, so it clears whoever sent the last one on; T2 fills it again when it sends this one (see `saveUnifiedReview` in lib/review-platform/unified).
	const t2ReviewerField = reviewerEmail === undefined ? null : { [fieldKey(t2Reviewer)]: "" }

	// The override, reviewer and justification columns may not exist yet on a base that predates them. Airtable rejects a whole PATCH for one unknown field, so ask first and leave them out when absent rather than losing the status with them.
	const overrides: { [_: string]: unknown } = {}
	// The maker's address as it stands now, so a decision ships the address they hold rather than the one from hand-in. Only set when there is one: a blank never overwrites what the row already holds.
	let addressFields: { [_: string]: string } = {}
	const deflationFields: { [_: string]: unknown } = {}
	const alternateFields: { [_: string]: unknown } = {}
	const additionalFields: { [_: string]: unknown } = {}
	const specificFields: { [_: string]: unknown } = {}
	const overrideJustificationFields: { [_: string]: unknown } = {}
	let reviewerWritable = false
	let t2ReviewerWritable = false
	const config = getAirtableConfig()
	if (config) {
		let writable = new Set<string>()
		try {
			writable = await existingColumns(config, YSWS_SUBMISSION.tableId, [
				...Object.values(LOOPS_REVIEW_OVERRIDE),
				t1Reviewer.name,
				t2Reviewer.name,
				overrideHoursSpent.name,
				deflationField.name,
				alternateTrackingField.name,
				additionalJustification.name,
				specificFeaturesField.name,
				overrideHoursSpentJustification.name,
			])
		} catch (err) {
			// A probe failure is not a reason to lose the status; the next decision retries it.
			console.error(
				`[airtable] could not check whether the Loops override, reviewer and justification columns exist; writing the decision for ${themeProjectId} (${phase}) without them:`,
				err,
			)
		}
		reviewerWritable = writable.has(t1Reviewer.name)
		t2ReviewerWritable = writable.has(t2Reviewer.name)
		const hasDeflationColumns = writable.has(overrideHoursSpent.name) && writable.has(deflationField.name)
		const hasAlternateColumn = writable.has(alternateTrackingField.name)
		const hasSpecificColumn = writable.has(specificFeaturesField.name)
		if (writable.has(overrideHoursSpentJustification.name)) {
			const key = fieldKey(overrideHoursSpentJustification)
			if (overrideJustification !== undefined) overrideJustificationFields[key] = overrideJustification ?? ""
			// A website approval's account replaces every other column in the pipeline, so once that approval no longer stands its text must not either. Only text Half Life wrote is cleared: on a row that never had a website approval the column is the program team's.
			else if (status !== YSWS_REVIEW_STATUS.approved && (await wroteOverrideJustification(themeProjectId, phase)))
				overrideJustificationFields[key] = ""
		}
		// The reviewer's "Justification notes", written verbatim, with the project link after it. Undefined is a caller that does not know the column; null or blank clears the note, so a reversal or a decision with no note cannot leave the previous review's words on the row.
		if (writable.has(additionalJustification.name) && justificationNotes !== undefined)
			additionalFields[fieldKey(additionalJustification)] = additionalJustificationCell(
				justificationNotes,
				projectUrl(themeProjectId),
			)
		if (writable.size > 0)
			try {
				const [project, submission] = await Promise.all([
					db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
						.select("approvedHours", "designApprovedHours", "theme", "title", "userId")
						.first(),
					db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
						.orderBy(row => row.createdAt.desc())
						.select("scheduledWeek")
						.include("reviews", reviews =>
							reviews
								.where({ invalidated: false })
								.orderBy(review => review.createdAt.desc())
								.select("reason", "technicalFeatures"),
						)
						.first(),
				])
				if (project) {
					const address = await readAddressSnapshot(project.userId)
					if (address.pii.line1) addressFields = addressCells(address.pii)
					else await noteAddressGap(address.gap, themeProjectId, phase)
					// The phone is refreshed with the address: both are what fulfilment ships against, and a stored number is kept rather than cleared when none is held.
					if (address.pii.phone) addressFields[fieldKey(YSWS_SUBMISSION.fields.phone)] = address.pii.phone
					const week = submission?.scheduledWeek ?? scheduledWeekFor(project.theme, phase)
					const values = reviewOverrideValues(projectDisplayTitle(project), week)
					for (const [field, value] of Object.entries(values)) if (writable.has(field)) overrides[field] = value

					const row =
						hasSpecificColumn || (status === YSWS_REVIEW_STATUS.approved && (hasDeflationColumns || hasAlternateColumn))
							? await readReviewRow(config, recordId)
							: null
					// The review's internal note, which is the reviewer's own reasoning rather than the words they sent the maker. It is the "Justification notes" field, and the fallback for the deflation column.
					const reviewReason = submission?.reviews[0]?.reason?.trim() || null
					// The reviewer's technical features: what they said the project has that accounts for the hours. The section is replaced wholesale, not composed.
					const reviewerFeatures = submission?.reviews[0]?.technicalFeatures?.trim() || null
					// The dedicated deflation reason when the decision carried one; never the maker's note, which is quoted in the email and says nothing about why hours came down.
					const justificationReason = deflationReasonText(deflationReason, reviewReason)
					if (hasDeflationColumns)
						Object.assign(deflationFields, deflationColumns(project, phase, status, justificationReason, row))
					if (hasSpecificColumn)
						specificFields[fieldKey(specificFeaturesField)] = reviewerTechnicalFeaturesCell(reviewerFeatures)
					if (hasAlternateColumn && row && status === YSWS_REVIEW_STATUS.approved)
						alternateFields[fieldKey(alternateTrackingField)] = await approvalAlternateTracking(
							themeProjectId,
							phase,
							row,
						)
				}
			} catch (err) {
				// The status still lands; this names the extra values that did not.
				console.error(
					`[airtable] could not build the Loops override and justification values for ${themeProjectId} (${phase}); writing the decision without them:`,
					err,
				)
			}
	}

	const complete = {
		...statusField,
		...noteField,
		...(reviewerWritable && reviewerField ? reviewerField : {}),
		...(t2ReviewerWritable && t2ReviewerField ? t2ReviewerField : {}),
		...overrides,
		...deflationFields,
		...alternateFields,
		...additionalFields,
		...specificFields,
		...overrideJustificationFields,
		...addressFields,
	}
	if (stillStands && !(await stillStands())) return SUPERSEDED
	const moved = await updateYswsRecord(recordId, complete)
	if (moved.ok) return { updated: true }

	// The complete write was refused. Keep the status load-bearing, and keep the overrides, hours and justification columns with it so the email can still name the project and the payout still sees the cut.
	const core = await updateYswsRecord(recordId, {
		...statusField,
		...overrides,
		...deflationFields,
		...alternateFields,
		...additionalFields,
		...specificFields,
		...overrideJustificationFields,
	})
	if (!core.ok) {
		const statusOnly = await updateYswsRecord(recordId, statusField)
		if (!statusOnly.ok) return { reason: statusOnly.reason, updated: false }
	}
	const noted = await updateYswsRecord(recordId, noteField)
	const reviewed =
		reviewerWritable && reviewerField
			? await updateYswsRecord(recordId, {
					...reviewerField,
					...(t2ReviewerWritable && t2ReviewerField ? t2ReviewerField : {}),
				})
			: null
	return {
		updated: true,
		...(noted.ok ? {} : { noteFailed: noted.reason }),
		...(reviewed && !reviewed.ok ? { reviewerFailed: reviewed.reason } : {}),
	}
}

/**
 * Put a decision on the submission's Airtable row, for Loops, and log whatever did not land.
 *
 * Every decision path calls this once its own change has committed – the review console, and an admin's un-approve or reopen – so the row cannot be moved by one path and left behind by another. `status` is the state the phase is now in, `note` is the reviewer's own words, and `reviewerEmail` is who made the decision, each null to clear its column. `deflationReason` is the reviewer's justification for a cut, which is preferred over the review's internal note in the deflation column. `justificationNotes` is the reviewer's "Justification notes", written to `Justification - Additional Justification`; omit it to leave that column alone, or pass null to clear it. `overrideJustification` is a website approval's signed account, for `Optional - Override Hours Spent Justification` (see `syncReviewDecisionToYsws`).
 *
 * Never throws: the review is already committed when this runs, so a failure is logged rather than raised. That is load-bearing – a throw would surface as an error on a decision that has already been applied.
 */
export async function mirrorReviewDecision(...decision: DecisionWrite): Promise<void> {
	const [themeProjectId, phase, status] = decision
	let mirrored: DecisionWritten
	try {
		mirrored = await syncReviewDecisionToYsws(...decision)
	} catch (err) {
		// The reads before the write can fail too (settings, the row's id), and the promise above is that nothing here reaches the caller: a throw would surface as a 5xx on a decision that has already been applied.
		mirrored = { reason: `could not set the review status: ${messageOf(err)}`, updated: false }
	}
	// Not a failure: a switched-off sync means the base is deliberately not the one to update.
	if (mirrored.reason === "sync_disabled") return
	if (mirrored.reason === "no_row") {
		// A decision needs a hand-in, so its missing row is one whose own write failed. A phase back in review is the hand-in retry's to write.
		if (getAirtableConfig() && status !== YSWS_REVIEW_STATUS.pending)
			await recordMirrorFailure(themeProjectId, phase, status, "the hand-in has no Airtable row yet", false)
		return
	}
	const failure = describeFailure(mirrored)
	if (failure) await recordMirrorFailure(themeProjectId, phase, status, failure.detail, failure.partial)
	else await settleOutstanding(themeProjectId, phase, status)
}

/** What of a decision did not land, or null when all of it did. `partial` is set when its status is on the row. */
export function describeFailure(written: DecisionWritten): { detail: string; partial: boolean } | null {
	if (!written.updated) return { detail: written.reason ?? "unknown", partial: false }
	if (written.noteFailed)
		return { detail: `moved the status but could not write the reviewer's note: ${written.noteFailed}`, partial: true }
	if (written.reviewerFailed)
		return {
			detail: `moved the status but could not write the pass 1 reviewer: ${written.reviewerFailed}`,
			partial: true,
		}
	return null
}

/** Whether an audit row's metadata is about this decision mirror, and for which phase. */
export function mirroredPhase(metadata: unknown): Phase | null {
	if (!isRecord(metadata) || metadata.kind !== "review_decision") return null
	// A success names the phase under its own key: `lastRecordId` reads `phase` as "this row wrote the submission".
	const phase = metadata.phase ?? metadata.decisionPhase
	return phase === Phase.DESIGN || phase === Phase.BUILD ? phase : null
}

/** Record that a phase's row shows where the phase stands, which takes its earlier failures off the retry list. */
export async function markDecisionSettled(themeProjectId: string, phase: Phase, status: string): Promise<void> {
	await logAudit({
		action: AuditAction.AIRTABLE_SYNC_SUCCESS,
		metadata: { decisionPhase: phase, kind: "review_decision", status },
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
}

/** After a mirror that landed: settle the phase if an earlier one had failed. Never throws, as the mirror promises. */
async function settleOutstanding(themeProjectId: string, phase: Phase, status: string): Promise<void> {
	try {
		const failures = await db.orm.public.AuditLog.where({
			action: AuditAction.AIRTABLE_SYNC_FAILURE,
			targetId: themeProjectId,
		})
			.select("metadata")
			.all()
		if (failures.some(row => mirroredPhase(row.metadata) === phase))
			await markDecisionSettled(themeProjectId, phase, status)
	} catch (err) {
		console.error(`[airtable] could not settle the earlier failures of ${themeProjectId} (${phase}):`, err)
	}
}

/** What a held approval decided at T1, for the columns its row shows before T2 sends it on. */
export interface HeldDecision {
	/** The approval's frozen total, which the project has not taken yet. */
	approvedHours: number | null
	deflationReason: string | null
	/** The approval's signed account, for `Optional - Override Hours Spent Justification`. */
	justification: string | null
	/** The reviewer's internal note ("Justification notes"). */
	reason: string | null
	reviewerEmail: string | null
}

/**
 * Mark a console approval held for T2 as `T1 Approved` on its row, with what T1 decided: the T1 Reviewer, the hours and their deflation justification, the account, the technical features, the reviewer's notes and the alternate tracking method, as an approval wrote them before the hold.
 *
 * Nothing a `Loops - …` column holds is written, and neither is the address: the maker's note, the project overrides and the shipping details travel with T2's send, so nothing here gives email-tools a changed value to send on. The hours come from the approval rather than the project, which only takes them when T2 applies it. If the row refuses the T1 columns the status is still written alone. Never throws, for the same reason as `mirrorReviewDecision`.
 */
export async function markHeldApproval(themeProjectId: string, phase: Phase, decision?: HeldDecision): Promise<void> {
	const status = YSWS_REVIEW_STATUS.t1Approved
	try {
		if (!(await getProgramSettings()).airtableSyncEnabled) return
		const written = await withYswsWriteLock(themeProjectId, phase, () =>
			writeHeldApproval(themeProjectId, phase, decision),
		)
		// No row yet: the hand-in retry writes one, and its status reads `T1 Approved` from the phase.
		if (written.reason === "no_row") return
		const failure = describeFailure(written)
		if (failure) await recordMirrorFailure(themeProjectId, phase, status, failure.detail, failure.partial)
		else await settleOutstanding(themeProjectId, phase, status)
	} catch (err) {
		await recordMirrorFailure(themeProjectId, phase, status, messageOf(err), false)
	}
}

/** `markHeldApproval`'s write, for a caller already holding the write lock. */
export async function writeHeldApproval(
	themeProjectId: string,
	phase: Phase,
	decision?: HeldDecision,
	stillStands?: StillStands,
): Promise<DecisionWritten> {
	const recordId = await lastRecordId(themeProjectId, phase)
	if (!recordId) return { reason: "no_row", updated: false }
	const statusField = { [fieldKey(YSWS_SUBMISSION.fields.reviewStatus)]: YSWS_REVIEW_STATUS.t1Approved }
	const t1 = decision ? await heldDecisionColumns(themeProjectId, phase, recordId, decision) : {}
	if (stillStands && !(await stillStands())) return SUPERSEDED
	const moved = await updateYswsRecord(recordId, { ...statusField, ...t1 })
	if (moved.ok) return { updated: true }
	if (Object.keys(t1).length === 0) return { reason: moved.reason, updated: false }
	const statusOnly = await updateYswsRecord(recordId, statusField)
	return statusOnly.ok ? { reviewerFailed: moved.reason, updated: true } : { reason: statusOnly.reason, updated: false }
}

/** The T1 columns of a held approval's row, leaving out any the base does not have. Empty when they cannot be built, so the status still lands. */
async function heldDecisionColumns(
	themeProjectId: string,
	phase: Phase,
	recordId: string,
	decision: HeldDecision,
): Promise<{ [_: string]: unknown }> {
	const config = getAirtableConfig()
	if (!config) return {}
	const {
		additionalJustification,
		alternateTracking,
		deflationJustification: deflationField,
		overrideHoursSpent,
		overrideHoursSpentJustification,
		specificTechnicalFeatures,
		t1Reviewer,
		t2Reviewer,
	} = YSWS_SUBMISSION.fields
	try {
		const writable = await existingColumns(config, YSWS_SUBMISSION.tableId, [
			additionalJustification.name,
			alternateTracking.name,
			deflationField.name,
			overrideHoursSpent.name,
			overrideHoursSpentJustification.name,
			specificTechnicalFeatures.name,
			t1Reviewer.name,
			t2Reviewer.name,
		])
		const cells: { [_: string]: unknown } = {}
		if (writable.has(t1Reviewer.name)) cells[fieldKey(t1Reviewer)] = decision.reviewerEmail ?? ""
		if (writable.has(t2Reviewer.name)) cells[fieldKey(t2Reviewer)] = ""
		if (writable.has(overrideHoursSpentJustification.name) && decision.justification)
			cells[fieldKey(overrideHoursSpentJustification)] = decision.justification
		if (writable.has(additionalJustification.name))
			cells[fieldKey(additionalJustification)] = additionalJustificationCell(
				decision.reason,
				projectUrl(themeProjectId),
			)
		if (writable.has(specificTechnicalFeatures.name)) {
			const review = await db.orm.public.SubmissionReview.where({ invalidated: false })
				.where(candidate => candidate.submission.some(s => s.themeProjectId.eq(themeProjectId)))
				.where(candidate => candidate.submission.some(s => s.phase.eq(phase)))
				.orderBy(candidate => candidate.createdAt.desc())
				.select("technicalFeatures")
				.first()
			cells[fieldKey(specificTechnicalFeatures)] = reviewerTechnicalFeaturesCell(
				review?.technicalFeatures?.trim() || null,
			)
		}
		const row = await readReviewRow(config, recordId)
		if (writable.has(overrideHoursSpent.name) && writable.has(deflationField.name))
			Object.assign(
				cells,
				deflationColumns(
					{ approvedHours: decision.approvedHours, designApprovedHours: decision.approvedHours },
					phase,
					YSWS_REVIEW_STATUS.approved,
					deflationReasonText(decision.deflationReason, decision.reason),
					row,
				),
			)
		if (writable.has(alternateTracking.name) && row)
			cells[fieldKey(alternateTracking)] = await approvalAlternateTracking(themeProjectId, phase, row)
		return cells
	} catch (err) {
		console.error(
			`[airtable] could not build the T1 columns for ${themeProjectId} (${phase}); marking it T1 Approved without them:`,
			err,
		)
		return {}
	}
}

/**
 * Log a decision that did not reach the base, and write an `AIRTABLE_SYNC_FAILURE` row so an admin can see it on `/admin/audit`. `partial` is set when the status did land and only a column behind it did not. The audit write is itself best-effort: a failure to record a failure must not reach the caller either.
 */
export async function recordMirrorFailure(
	themeProjectId: string,
	phase: Phase,
	status: string,
	detail: string,
	partial: boolean,
	replay?: { stuck: boolean },
): Promise<void> {
	console.error(`[airtable] ${themeProjectId} (${phase}) to "${status}": ${detail}`)
	await logAudit({
		action: AuditAction.AIRTABLE_SYNC_FAILURE,
		metadata: {
			error: detail,
			kind: "review_decision",
			partial,
			phase,
			status,
			...(replay ? { replay: true, ...replay } : {}),
		},
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
}
