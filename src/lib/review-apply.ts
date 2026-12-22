import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { getTierOrThrow } from "@/lib/config/tiers"
import { lockUserCredit } from "@/lib/currency"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { assertPayoutAllowed } from "@/lib/moderation"
import { statusFor } from "@/lib/phase"
import { ensurePrinterAward } from "@/lib/printer"
import db from "@/lib/prisma8"
import {
	applyDeferredBuildApproval,
	assertKeptGrantTerms,
	type DecidedValues,
	type FinalizeInput,
	type FinalizeOutcome,
	projectDecisionUpdate,
	reconcileBuildCredit,
	reconcileDesignCredit,
} from "@/lib/review-finalize"

/**
 * Apply an approval the review console held for T2.
 *
 * The console records an approval and freezes its numbers at T1 but moves nothing (see `holdForT2` in lib/review-finalize), so this is where the phase becomes `approved`, the hours and grant land on the project, the coins and the completion bonus are paid, and the maker's notice can go out. It reuses the review's frozen values rather than recomputing them, so the number an admin sees at T2 is the number that pays, and it re-checks the payout rules under the credit lock because a ban or a kept grant can have arrived since the reviewer decided.
 *
 * Returns null when the approval was already applied, which is how a legacy approval paid at T1 and a retried T2 save are both left alone; the caller still writes the row and stamps it.
 */
export async function applyHeldApproval(reviewId: string, adminId: string): Promise<FinalizeOutcome | null> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.include("submission", handIn =>
			handIn.include("themeProject", owned => owned.include("user", user => user.select("id", "printerGoalId"))),
		)
		.first()
	const submission = review?.submission
	const project = submission?.themeProject
	if (!review || !submission || !project?.user) throw new HttpError("NOT_FOUND", "No such approval")
	if (review.invalidated || review.result !== ReviewResult.APPROVED || review.reviewerId === null)
		throw new HttpError("CONFLICT", "This approval no longer stands")
	if (project.deletedAt) throw new HttpError("NOT_FOUND", "The project behind this approval is gone")
	const { phase } = submission
	const status = statusFor(project, phase)
	// A legacy approval was applied when it was made, and a retried T2 save finds the state its first attempt committed. Either way there is nothing left to pay.
	if (status === PhaseStatus.approved) return null
	if (status !== PhaseStatus.in_review)
		throw new HttpError("PHASE_LOCKED", "This phase is no longer waiting for its approval")

	const tier = review.frozenTier
	const tierDef = tier === null ? null : getTierOrThrow(tier)
	const banked = review.frozenBankedCoins
	const spendable = review.frozenSpendableCoins
	const decided: DecidedValues = {
		approvedHours: review.frozenApprovedHours,
		coins:
			banked === null && spendable === null
				? null
				: { banked: banked ?? 0, spendable: spendable ?? 0, total: (banked ?? 0) + (spendable ?? 0) },
		// The funded block frozen with the decision, so a tier-price change between T1 and T2 cannot move the boundary the payout was measured against.
		fundedHours: review.frozenFundingHours ?? 0,
		grantUsd: review.frozenGrantUsd,
		tier,
		tierDef,
	}
	// The decision as the reviewer made it, rebuilt from the review so `projectDecisionUpdate` and the credit notes are the same ones the console would have written.
	const input: FinalizeInput = {
		deflationReason: review.deflationReason,
		feedback: review.feedback,
		grantUsdOverride: review.grantUsdOverride,
		hoursOverride: review.hoursOverride,
		justification: review.justification,
		projectHours: review.projectHours,
		reason: review.reason,
		result: ReviewResult.APPROVED,
		reviewerEmail: review.reviewerEmail,
		reviewerId: review.reviewerId,
		reviewerName: review.reviewerName,
		submissionId: review.submissionId,
		technicalFeatures: review.technicalFeatures,
		tier: review.tierOverride,
	}

	const outcome = await db.transaction(async tx => {
		await lockUserCredit(tx, project.userId)
		// A ban, suspension or fraud flag between the decision and T2 stops the payout, exactly as it would have stopped the decision.
		await assertPayoutAllowed(tx, project.userId)
		// The review was read before the lock, so it may have been taken back or had its hours changed since.
		const standing = await tx.orm.public.SubmissionReview.where({ id: review.id, invalidated: false })
			.select("frozenApprovedHours", "frozenBankedCoins", "frozenSpendableCoins", "frozenGrantUsd", "frozenTier")
			.first()
		if (
			!standing
			|| standing.frozenApprovedHours !== review.frozenApprovedHours
			|| standing.frozenBankedCoins !== review.frozenBankedCoins
			|| standing.frozenSpendableCoins !== review.frozenSpendableCoins
			|| standing.frozenGrantUsd !== review.frozenGrantUsd
			|| standing.frozenTier !== review.frozenTier
		)
			throw new HttpError("CONFLICT", "This approval changed while it was being applied. Try again")

		const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: project.id })
			.select("buildStatus", "designStatus", "theme")
			.first()
		if (!fresh || statusFor(fresh, phase) !== PhaseStatus.in_review)
			throw new HttpError("CONFLICT", "This phase is no longer waiting for its approval")
		// A build whose design was taken back between T1 and T2 must not be paid on top of an un-approved design.
		if (phase === Phase.BUILD && fresh.theme !== Theme.WARMUP && fresh.designStatus !== PhaseStatus.approved)
			throw new HttpError("DESIGN_NOT_APPROVED", "This project's design is no longer approved")

		if (phase === Phase.DESIGN) await assertKeptGrantTerms(tx, project.id, decided)

		await tx.orm.public.ThemeProject.where({ id: project.id }).updateFirst(
			projectDecisionUpdate(input, project, phase, PhaseStatus.approved, true, decided),
		)
		if (phase === Phase.DESIGN) await reconcileDesignCredit(tx, input, project, true, decided)
		else await reconcileBuildCredit(tx, input, project, true, decided)

		const award = await ensurePrinterAward(tx, project.userId)
		return {
			approvedHours: decided.approvedHours,
			coins: decided.coins,
			grantUsd: decided.grantUsd,
			phase,
			printerQualified: Boolean(award),
			result: ReviewResult.APPROVED,
			themeProjectId: project.id,
			tier: decided.tier,
		} satisfies FinalizeOutcome
	})

	await logAudit({
		action: AuditAction.REVIEW_APPROVE,
		actorId: adminId,
		metadata: {
			after: {
				approvedHours: outcome.approvedHours,
				coins: outcome.coins,
				grantUsd: outcome.grantUsd,
				status: PhaseStatus.approved,
				tier: outcome.tier,
			},
			appliedAtT2: true,
			before: { status: PhaseStatus.in_review },
			phase,
			reviewerId: review.reviewerId,
			reviewId: review.id,
			submissionId: review.submissionId,
		},
		targetId: project.id,
		targetType: "ThemeProject",
	})

	// The design is now approved, so a build approval kept before it can finally be recorded (and itself held for its own T2).
	if (phase === Phase.DESIGN)
		await applyDeferredBuildApproval(project.id).catch(err =>
			console.error(`[review] deferred build approval for ${project.id} failed:`, err),
		)

	return outcome
}
