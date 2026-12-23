import "server-only"
import { markHeldApproval, mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusForResult } from "@/lib/airtable/sync-labels"
import { ReviewResult } from "@/lib/enums"
import { notifyReviewOutcome } from "@/lib/notifications"
import type { FinalizeOutcome } from "@/lib/review-finalize"

/** What a decision carries past the review itself: the Airtable row and the maker's notice. */
export interface PublishedDecision {
	deflationReason: string | null
	feedback: string
	justification: string | null
	reason: string | null
	reviewerEmail: string | null
}

/**
 * Everything a committed decision sends outside Postgres. Called after the decision has committed, from the decision route and from a deferred build approval being applied, so both publish the same way.
 *
 * `skipMirror` is for an approval T2 applied: the row was written by the T2 save itself (the status and note are part of that write), so only the maker's notice is left.
 */
export async function publishReviewDecision(
	outcome: FinalizeOutcome,
	decision: PublishedDecision,
	opts: { skipMirror?: boolean } = {},
): Promise<void> {
	if (!opts.skipMirror)
		await mirrorReviewDecision(
			outcome.themeProjectId,
			outcome.phase,
			reviewStatusForResult(outcome.result),
			decision.feedback || null,
			decision.reviewerEmail,
			decision.deflationReason,
			decision.reason,
			// Undefined from a page that composed none, which leaves the column to the formula.
			outcome.result === ReviewResult.APPROVED ? (decision.justification ?? undefined) : undefined,
		)
	// An approval is not the maker's to hear about until T2 sends it on (see `notifyApprovalSentOn`).
	if (outcome.result !== ReviewResult.APPROVED)
		await notifyReviewOutcome({
			// A console reviewer always writes the note themselves, so an empty one is an empty one rather than a missing field.
			note: decision.feedback || null,
			phase: outcome.phase,
			result: outcome.result,
			themeProjectId: outcome.themeProjectId,
		})
}

/** What an approval held for T2 sends at T1: its row's `T1 Approved` and the T1 columns (see `markHeldApproval`). The maker's notice and the rest of the row wait for T2. */
export async function publishHeldApproval(outcome: FinalizeOutcome, decision: PublishedDecision): Promise<void> {
	await markHeldApproval(outcome.themeProjectId, outcome.phase, {
		approvedHours: outcome.approvedHours,
		deflationReason: decision.deflationReason,
		justification: decision.justification,
		reason: decision.reason,
		reviewerEmail: decision.reviewerEmail,
	})
}
