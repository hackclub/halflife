import { LOOPS_REVIEW_OVERRIDE, YSWS_REVIEW_STATUS } from "@/lib/airtable/schema"
import { WARMUP_WEEK_ID } from "@/lib/config/program"
import { PhaseStatus, ReviewResult } from "@/lib/enums"

/**
 * The Loops status for a phase in this state.
 *
 * A row is not only written at hand-in: a re-submission and an admin refresh write it again, and both used to stamp "Pending Review" unconditionally – which would put a decided row back to pending and have Loops tell the maker it was never reviewed. Reading the state means the column always says what the phase is, whichever write last touched it. `draft` never has a row at all, and reads as pending only so this is total.
 */
export function reviewStatusFor(status: PhaseStatus, heldApproval = false): string {
	// A console approval held for T2 leaves the phase `in_review` (see `holdForT2` in lib/review-finalize), so the caller says whether its latest hand-in was approved.
	if (status === PhaseStatus.in_review && heldApproval) return YSWS_REVIEW_STATUS.t1Approved
	if (status === PhaseStatus.approved) return YSWS_REVIEW_STATUS.approved
	if (status === PhaseStatus.rejected) return YSWS_REVIEW_STATUS.rejected
	if (status === PhaseStatus.update_requested) return YSWS_REVIEW_STATUS.changesRequested
	return YSWS_REVIEW_STATUS.pending
}

/**
 * The Loops status for a decision, read off the phase state it lands on rather than a second mapping: an approval moves the phase to `approved` (at T2 for a console approval, see `applyHeldApproval`), changes to `update_requested`, a rejection to `rejected` (see `finalizeReview`). One table, so a status can never disagree with the state it mirrors.
 */
export function reviewStatusForResult(result: ReviewResult): string {
	const after =
		result === ReviewResult.APPROVED
			? PhaseStatus.approved
			: result === ReviewResult.RETURNED
				? PhaseStatus.update_requested
				: PhaseStatus.rejected
	return reviewStatusFor(after)
}

/**
 * The `Loops - halfLifeProjectWeek` label for a scheduled week.
 *
 * A single select written with `typecast: false`, so the string has to already be an option in the base – and a week outside 1–10 has no option unless one is named for it. The warm-up's week 0 is labelled `Warm-up`, which the base has as an option, so warm-up rows read the same as the season rows. Any other value is null (left blank), not a made-up label a write would then have to shed.
 */
export function projectWeekLabel(week: number): string | null {
	if (week === WARMUP_WEEK_ID) return "Warm-up"
	return week >= 1 && week <= 10 ? `Week ${week}` : null
}

/**
 * A zero-width stamp appended to an override value.
 *
 * The poller compares values to decide whether a field changed, and the dispatcher's override strategy then always sends whatever is in the envelope. A decision on the same project, or two decisions that name the same week, would otherwise write the same value the field already holds and be invisible to the poller. The stamp changes the source value without changing what the email renders.
 */
const ZERO_WIDTH = ["\u200B", "\u200C", "\u200D", "\u2060"]

function overrideStamp(value: string): string {
	let n = Date.now()
	let stamp = ""
	for (let i = 0; i < 8; i += 1) {
		stamp += ZERO_WIDTH[n % ZERO_WIDTH.length]
		n = Math.floor(n / ZERO_WIDTH.length)
	}
	return `${value}${stamp}`
}

/**
 * The two values a decision puts on its row's override columns.
 *
 * Exported so the field names and the week label can be checked without a database or an Airtable call: a typo in either name is the difference between email-tools recognising the field and ignoring it.
 */
export function reviewOverrideValues(title: string, week: number | null): { [_: string]: string } {
	return {
		[LOOPS_REVIEW_OVERRIDE.projectName]: overrideStamp(title),
		[LOOPS_REVIEW_OVERRIDE.projectWeek]: overrideStamp(projectWeekLabel(week ?? 0) ?? ""),
	}
}
