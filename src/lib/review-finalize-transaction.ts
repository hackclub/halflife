import "server-only"
import type { PrinterGoal } from "@/lib/config/printers"
import { Phase, PhaseStatus, ReviewPass, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { getHoursBreakdown, type HoursBreakdown, type MakerRecordings } from "@/lib/hours"
import { statusFor } from "@/lib/phase"
import type { DbOrTx } from "@/lib/prisma8"
import { assertHackatimeCurrent } from "@/lib/review-finalize-computation"
import type { DecidedValues, FinalizeInput } from "@/lib/review-finalize-types"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

export interface DecisionHours {
	approvedHours: number | null
	breakdown: HoursBreakdown
}

/**
 * Re-read the submission and its claim under the credit lock, so a revert, an un-approval, a reopen or another reviewer's claim that committed since the page loaded cannot slip past.
 */
export async function assertDecisionStillOpen(
	tx: DbOrTx,
	input: FinalizeInput,
	themeProjectId: string,
	phase: Phase,
	approving: boolean,
): Promise<void> {
	// Re-read inside the transaction: the review page may have been open for a while, and the participant may have withdrawn in the meantime.
	const fresh = await tx.orm.public.PhaseSubmission.whereUnique({ id: input.submissionId })
		.select("resolvedAt")
		.include("themeProject", owner => owner.select("buildStatus", "designStatus"))
		.first()
	if (!fresh) throw new HttpError("NOT_SUBMITTED", "This submission has been withdrawn")
	if (fresh.resolvedAt) throw new HttpError("ALREADY_RESOLVED", "Already decided")
	// Under the lock, where a revert, an un-approval or a reopen that commits between the read above and this write cannot slip past.
	if (!fresh.themeProject || statusFor(fresh.themeProject, phase) !== PhaseStatus.in_review)
		throw new HttpError("PHASE_LOCKED", "This phase is not awaiting a review")

	// Re-check the claim under the transaction too. The check before it ran against a read taken when the page opened, so another reviewer can have claimed the submission since; without this the decision would proceed and delete their live claim on the way out.
	const claim = await tx.orm.public.ReviewClaim.where({ submissionId: input.submissionId }).first()
	if (claim && claim.reviewerId !== input.reviewerId && parseDbTimestamp(claim.expiresAt) > new Date())
		throw new HttpError("CLAIMED_BY_OTHER", "Another reviewer holds the claim on this submission")

	// Re-check the design ordering under the same per-user lock the un-approve path takes. The check before the transaction ran against a read taken before the live Hackatime fetch; an admin can un-approve the design in that window, and a build approval must not pay out of order. Taking the lock first means this read sees either the un-approval (and refuses) or blocks it until this decision has committed.
	if (approving && phase === Phase.BUILD) {
		const design = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("designStatus", "theme")
			.first()
		if (design?.theme !== Theme.WARMUP && design?.designStatus !== PhaseStatus.approved)
			throw new HttpError("DESIGN_NOT_APPROVED", "Approve this project's design before approving the build")
	}
}

/** Hours are coins: one approved hour mints five of them, and the design tier's funded block is measured against the same number. A reviewer may cut the claimed total, but paying above what was logged is a credit decision – otherwise REVIEW_SUBMISSIONS quietly carries the authority MANAGE_CREDIT withholds, up to MAX_APPROVED_HOURS per phase plus the grant that tier buys. */
export function assertWithinClaim(input: FinalizeInput, breakdown: HoursBreakdown): void {
	if (input.enforceClaimCeiling && (input.hoursOverride ?? 0) > breakdown.computedTotal)
		throw new HttpError("FORBIDDEN", "Approving more hours than were logged requires the MANAGE_CREDIT permission")
}

/**
 * The hours a decision approves: the reviewer's own number, or the logged total read under the lock.
 */
export async function decisionHours(
	tx: DbOrTx,
	input: FinalizeInput,
	themeProjectId: string,
	phase: Phase,
	approving: boolean,
	/** The coverage the live check was made with. */
	recordings?: MakerRecordings,
): Promise<DecisionHours> {
	// The hours, read under the lock rather than before it. The hours-approval route takes this same lock before it rewrites a session or a link, so a batch that rewrote them while this decision was waiting for Hackatime is already in this read, and one still waiting cannot commit until this decision has. The total the decision freezes is the total the rows hold at the moment it is made.
	const breakdown = await getHoursBreakdown(themeProjectId, phase, { client: tx, recordings })
	// Checked again here because this is the breakdown that is frozen: a sync can have replaced what the live check stored.
	assertHackatimeCurrent(input, approving, breakdown)
	if (approving) assertWithinClaim(input, breakdown)
	const approvedHours = approving ? (input.hoursOverride ?? breakdown.computedTotal) : null
	return { approvedHours, breakdown }
}

/**
 * Record on each Hackatime link what this approval counted for it, so a later change to the approval's hours leaves out time tracked since (`asDecided` in `getHoursBreakdown`).
 *
 * A link whose time could not be measured is left without a record: the approval went out on hours set by hand, and its own figure is not one to pay later.
 */
export async function settleHackatimeLinks(
	tx: DbOrTx,
	themeProjectId: string,
	phase: Phase,
	breakdown: HoursBreakdown,
): Promise<void> {
	const settled =
		!breakdown.hackatimeStale && !breakdown.hackatimeOverlapUnknown && !breakdown.hackatimePairOverlapUnknown
	const counted = new Map(breakdown.hackatimeLinks.map(link => [link.id, link]))
	const links = await tx.orm.public.HackatimeLink.where({ phase, themeProjectId })
		.select("claimedSecondsAtReview", "hoursApproved", "id")
		.all()
	for (const { claimedSecondsAtReview, hoursApproved, id } of links) {
		const link = counted.get(id)
		if (!link) continue
		const seconds = Math.round(link.claimedSeconds)
		if (hoursApproved === null)
			await tx.orm.public.HackatimeLink.where({ id }).updateFirst({ claimedSecondsAtReview: settled ? seconds : null })
		// Work done after the reviewer's cut was counted on top of it, so it becomes part of the approved figure.
		else if (settled && claimedSecondsAtReview !== null && seconds > claimedSecondsAtReview)
			await tx.orm.public.HackatimeLink.where({ id }).updateFirst({
				claimedSecondsAtReview: seconds,
				hoursApproved: (link.approvedSeconds ?? 0) / 3600,
			})
	}
}

export async function acceptUnreviewedSessions(
	tx: DbOrTx,
	input: FinalizeInput,
	themeProjectId: string,
	phase: Phase,
	snapshotAt: Date,
): Promise<void> {
	await tx.orm.public.WorkSession.where({
		deletedAt: null,
		phase,
		themeProjectId,
	})
		.where(session => session.hoursApproved.isNull())
		.where(session => session.createdAt.lt(formatDbTimestamp(snapshotAt)))
		.updateAll({ reviewedAt: formatDbTimestamp(new Date()), reviewedById: input.reviewerId })
}

/**
 * Write the review row: the decision as the reviewer made it, and the numbers it froze.
 */
export async function createSubmissionReview(
	tx: DbOrTx,
	input: FinalizeInput,
	decided: DecidedValues,
	breakdown: HoursBreakdown,
	goal: PrinterGoal,
	approving: boolean,
): Promise<void> {
	await tx.orm.public.SubmissionReview.create({
		deflationReason: input.deflationReason?.trim() || null,
		feedback: input.feedback,
		frozenApprovedHours: decided.approvedHours,
		frozenBankedCoins: decided.coins?.banked ?? null,
		frozenBankHours: goal.paceHours,
		frozenEntryCount: breakdown.journalEntryCount,
		// The funded block the payout was measured against, which is what makes the frozen coins reproducible. A declined grant buys no parts, so it leaves an empty block and every approved hour paid.
		frozenFundingHours: decided.tierDef ? decided.fundedHours : null,
		frozenGrantUsd: decided.grantUsd,
		frozenHackatimeHours: breakdown.hackatimeHours,
		// Freeze what the reviewer was looking at. The tier table is expected to change mid-program, so without these there is no way to reconstruct why anyone was paid what they were paid.
		frozenJournalHours: breakdown.journalHours,
		frozenPrinterGoalId: goal.id,
		frozenSpendableCoins: decided.coins?.spendable ?? null,
		frozenTier: decided.tier,
		frozenTimelapseSeconds: breakdown.timelapseSeconds,
		grantUsdOverride: input.grantUsdOverride ?? null,
		hoursOverride: input.hoursOverride ?? null,
		justification: approving ? (input.justification ?? null) : null,
		pass: ReviewPass.FINAL,
		projectHours: input.projectHours ?? null,
		reason: input.reason ?? null,
		result: input.result,
		// Who decided, as contact details rather than only an account link: Ari's reviewers hold no Half Life account, so `reviewerId` is null for every Ari decision and the email is the only attribution the leaderboard has. Console reviewers carry both.
		reviewerEmail: input.reviewerEmail,
		reviewerId: input.reviewerId,
		reviewerName: input.reviewerName,
		submissionId: input.submissionId,
		technicalFeatures: input.technicalFeatures ?? null,
		tierOverride: input.tier ?? null,
	})
}
