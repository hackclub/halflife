import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { DEFAULT_GOAL_ID, printerById } from "@/lib/config/printers"
import { getTierOrThrow } from "@/lib/config/tiers"
import { lockUserCredit } from "@/lib/currency"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isIdentityVerified } from "@/lib/hca-profile"
import { getHoursBreakdown } from "@/lib/hours"
import { decisionRecordings } from "@/lib/hours-decision"
import { assertPayoutAllowed } from "@/lib/moderation"
import { statusFor } from "@/lib/phase"
import { ensurePrinterAward } from "@/lib/printer"
import db from "@/lib/prisma8"
import {
	assertHackatimeCurrent,
	coinsFor,
	fundedHoursFor,
	projectDecisionUpdate,
	stepTierForHours,
	tierForDecision,
} from "@/lib/review-finalize-computation"
import { assertKeptGrantTerms, reconcileBuildCredit, reconcileDesignCredit } from "@/lib/review-finalize-credit"
import {
	acceptUnreviewedSessions,
	assertDecisionStillOpen,
	assertWithinClaim,
	createSubmissionReview,
	decisionHours,
	settleHackatimeLinks,
} from "@/lib/review-finalize-transaction"
import type { DecidedValues, FinalizeInput, FinalizeOutcome } from "@/lib/review-finalize-types"
import { type PublishedDecision, publishHeldApproval, publishReviewDecision } from "@/lib/review-publish"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/** Asked outside the transaction, because `isIdentityVerified` may call HCA and that must not hold the credit lock. */
async function assertVerified(userId: string): Promise<void> {
	if (!(await isIdentityVerified(userId)))
		throw new HttpError(
			"NOT_VERIFIED",
			"This maker has not verified their identity. Ask them to verify at auth.hackclub.com before approving.",
		)
}

/** A declined grant defaults to nothing: the maker asked for no parts money, so approving the design must not mint one behind their back. An explicit reviewer override still wins – setting a number there is a deliberate choice, not an accident. */
const designGrantFor = (input: FinalizeInput, submission: { fundingDeclined: boolean }, tier: number): number =>
	input.grantUsdOverride ?? (submission.fundingDeclined ? 0 : getTierOrThrow(tier).grantUsd)

/**
 * Refuse a replacement `finalizeReview` would refuse, before the decision it replaces is taken back: that reversal commits on its own, and takes the coins of a paid approval with it.
 *
 * Only an approval can be refused. One waiting on its design is kept for later instead (see `deferBuildApproval`), so there is nothing to check yet.
 */
export async function assertReplacementAllowed(input: FinalizeInput): Promise<void> {
	if (input.result !== ReviewResult.APPROVED) return
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: input.submissionId })
		.include("themeProject")
		.first()
	const project = submission?.themeProject
	if (!submission || !project) throw new HttpError("NOT_FOUND", "Submission not found")
	const { phase } = submission
	if (phase === Phase.BUILD && project.theme !== Theme.WARMUP && project.designStatus !== PhaseStatus.approved) return

	await assertVerified(project.userId)
	await assertPayoutAllowed(db, project.userId)
	// Taking back a paid design clears its tier, which is the ceiling where the maker requested none.
	const paidDesign = phase === Phase.DESIGN && project.designStatus === PhaseStatus.approved
	const tier = tierForDecision(input, paidDesign ? { ...project, tier: null } : project, phase, true)

	const recordings = await decisionRecordings(project.id, phase)
	const live = await getHoursBreakdown(project.id, phase, { live: true, recordings })
	assertHackatimeCurrent(input, true, live)
	assertWithinClaim(input, live)

	if (phase !== Phase.DESIGN || !tier) return
	const grantUsd = designGrantFor(input, submission, tier)
	const hours = input.hoursOverride ?? live.computedTotal
	await assertKeptGrantTerms(
		db,
		project.id,
		stepTierForHours(input, phase, true, { grantUsd, tier, tierDef: getTierOrThrow(tier) }, hours),
	)
}

/**
 * Record a review decision and move everything that depends on it.
 *
 * The whole thing is one transaction because a partial application – status moved but credit not written, or credit written twice – is the failure that costs real money.
 *
 * An approval can be held for T2 (`holdForT2`): the review and its frozen numbers are written and the submission is resolved, but the phase, credit and grant wait for `applyHeldApproval` at T2. A return or rejection is never held.
 */
export async function finalizeReview(input: FinalizeInput): Promise<FinalizeOutcome> {
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: input.submissionId })
		.include("claim")
		.include("themeProject", proj => proj.include("user", user => user.select("id", "printerGoalId")))
		.first()
	if (!submission?.themeProject?.user) throw new HttpError("NOT_FOUND", "Submission not found")

	// Nobody reviews their own work. Every account gets its own five themed projects at signup, reviewers included, so without this a REVIEWER could approve their own design, set their own tier, and mint their own credit – which is exactly what the role is not supposed to be able to do. Admins are not exempt: the point is a second pair of eyes, not a trust level.
	if (submission.themeProject.userId === input.reviewerId)
		throw new HttpError("FORBIDDEN", "You cannot review your own submission")

	if (submission.resolvedAt) throw new HttpError("ALREADY_RESOLVED", "This submission has already been decided")
	if (
		submission.claim
		&& submission.claim.reviewerId !== input.reviewerId
		&& parseDbTimestamp(submission.claim.expiresAt) > new Date()
	)
		throw new HttpError("CLAIMED_BY_OTHER", "Another reviewer holds the claim on this submission")

	const project = submission.themeProject
	const projectUser = project.user
	if (!projectUser) throw new HttpError("NOT_FOUND", "Submission not found")
	const { phase } = submission
	// A submission row is not the authority on whether a phase is awaiting review: a revert leaves the row open while the phase goes back to its maker , so a stale row stays decidable forever. Deciding it would approve work nobody handed in – or, as a rejection, claw back an approval that has already paid out, which is what unapprovePhase exists for and what this path must not do without OVERRIDE_DECISIONS.
	if (statusFor(project, phase) !== PhaseStatus.in_review)
		throw new HttpError("PHASE_LOCKED", "This phase is not awaiting a review")
	const approving = input.result === ReviewResult.APPROVED
	// An approval the console holds for T2 records the reviewer's decision and freezes its numbers now, but moves no status, credit or grant until an admin sends the row on at T2 (see `applyHeldApproval`). A return or rejection still applies straight away.
	const held = approving && input.holdForT2 === true

	// A build cannot be approved before its design is. Submitting out of order is fine – see canSubmitPhase – but paying out of order is not. A warm-up project has no design to wait for: its one phase is whatever the form collected.
	if (
		approving
		&& phase === Phase.BUILD
		&& project.theme !== Theme.WARMUP
		&& project.designStatus !== PhaseStatus.approved
	)
		throw new HttpError("DESIGN_NOT_APPROVED", "Approve this project's design before approving the build")

	if (approving) await assertVerified(project.userId)

	const tier = tierForDecision(input, project, phase, approving)

	// Frozen before the snapshot read, so sessions created after it are not stamped as reviewed below.
	const snapshotAt = new Date()

	// The live Hackatime read is the one part of this that cannot happen inside the transaction: it is network I/O with a ten second timeout and two retries, so an interactive transaction would sit on a connection – and hold this maker's credit lock – for all of it. What it does is refresh the cache the decision then reads under the lock, so the number that ends up frozen is the fresh one.
	// The recordings are read here once and used by both reads. The cached one cannot see the maker's Lapse account, so on its own it would pay time the live one took off.
	const recordings = approving ? await decisionRecordings(project.id, phase) : undefined
	const live = await getHoursBreakdown(project.id, phase, { live: approving, recordings })
	assertHackatimeCurrent(input, approving, live)

	const grantUsd =
		approving && phase === Phase.DESIGN && tier ? designGrantFor(input, submission, tier) : project.grantUsd

	// The machine this participant is saving for is frozen alongside the tier for the pacing displays: it no longer sizes the payout, but the goal tracker still reads it to say what this week's work means for the goal. Someone who never chose one is paced against the default.
	const goal = printerById(projectUser.printerGoalId ?? DEFAULT_GOAL_ID)

	const tierDef = tier ? getTierOrThrow(tier) : null

	const nextStatus: PhaseStatus =
		input.result === ReviewResult.APPROVED
			? PhaseStatus.approved
			: input.result === ReviewResult.RETURNED
				? PhaseStatus.update_requested
				: PhaseStatus.rejected

	const outcome = await db.transaction(async tx => {
		// reconcileGrant reads a running sum and writes a delta against it, so it needs the same serialization the shop does.
		await lockUserCredit(tx, project.userId)

		// An approval is the payout those submissions earn, so a banned, suspended or flagged account is not paid – by Ari just as much as by a reviewer. Read inside the transaction, under the same lock every other payout takes, so a penalty written in the meantime is seen.
		if (approving) await assertPayoutAllowed(tx, project.userId)

		await assertDecisionStillOpen(tx, input, project.id, phase, approving)

		// The hours are read by `decisionHours`, under the lock, so the total the decision freezes is the total the rows hold at the moment it is made.
		const { approvedHours, breakdown } = await decisionHours(tx, input, project.id, phase, approving, recordings)

		// A tier's grant buys that tier's funded block of hours, so approved hours below the block step the tier down to the one they earn rather than paying a grant they cannot fund. Under every tier there is no parts grant at all. An explicit grant override is the reviewer's own number and is left alone, and the tier never steps up.
		const terms = stepTierForHours(input, phase, approving, { grantUsd, tier, tierDef }, approvedHours)

		const keptFundedHours = approving && phase === Phase.DESIGN ? await assertKeptGrantTerms(tx, project.id, terms) : 0

		// Both phases mint coins, by different rules. A design pays out only above the hours its grant bought – a declined grant (or a zero override) buys none, so every hour pays. A build has no funded block, so every hour pays. Either way every coin is spendable on anything. A voided design re-approved below the grant it kept still counts the hours that grant bought, so they are not paid twice.
		const fundedHours = Math.max(fundedHoursFor(terms), keptFundedHours)
		const decided: DecidedValues = {
			...terms,
			approvedHours,
			coins: coinsFor(phase, approving, approvedHours, terms.tier, fundedHours),
			fundedHours,
		}

		// Accept every unreviewed session at its claimed hours, so the per-session numbers stay consistent with the frozen total. Only sessions in the snapshot: one created after it was never counted in the frozen total.
		if (approving) {
			await acceptUnreviewedSessions(tx, input, project.id, phase, snapshotAt)
			await settleHackatimeLinks(tx, project.id, phase, breakdown)
		}

		await createSubmissionReview(tx, input, decided, breakdown, goal, approving)

		await tx.orm.public.PhaseSubmission.where({ id: input.submissionId }).updateFirst({
			resolvedAt: formatDbTimestamp(new Date()),
			resolvedResult: input.result,
		})

		await tx.orm.public.ReviewClaim.where({ submissionId: input.submissionId }).deleteAndCount()

		// Any decision replaces an approval kept for later. Left behind, it would apply itself if this decision were taken back.
		await tx.orm.public.DeferredBuildApproval.where({ submissionId: input.submissionId }).deleteAndCount()

		// A held approval stops here: the review and its frozen numbers are written, the submission is resolved, and the project keeps its `in_review` state, its credit and its grant until T2 (see `applyHeldApproval`). Everything below is the application the admin's T2 approval performs.
		if (held)
			return {
				approvedHours,
				coins: decided.coins,
				grantUsd: decided.grantUsd,
				held: true,
				phase,
				printerQualified: false,
				result: input.result,
				themeProjectId: project.id,
				tier: decided.tier,
			}

		await tx.orm.public.ThemeProject.where({ id: project.id }).updateFirst(
			projectDecisionUpdate(input, project, phase, nextStatus, approving, decided),
		)

		// Credit is reconciled to a target rather than appended, so approving the same build five times converges instead of compounding.
		if (phase === Phase.DESIGN) await reconcileDesignCredit(tx, input, project, approving, decided)
		if (phase === Phase.BUILD) await reconcileBuildCredit(tx, input, project, approving, decided)

		const award = approving ? await ensurePrinterAward(tx, project.userId) : null

		return {
			approvedHours,
			coins: decided.coins,
			grantUsd: decided.grantUsd,
			phase,
			printerQualified: Boolean(award),
			result: input.result,
			themeProjectId: project.id,
			tier: decided.tier,
		}
	})

	await logAudit({
		action:
			input.result === ReviewResult.APPROVED
				? AuditAction.REVIEW_APPROVE
				: input.result === ReviewResult.RETURNED
					? AuditAction.REVIEW_RETURN
					: AuditAction.REVIEW_REJECT,
		actorEmail: input.reviewerEmail,
		actorId: input.reviewerId,
		metadata: {
			after: {
				approvedHours: outcome.approvedHours,
				coins: outcome.coins,
				grantUsd: outcome.grantUsd,
				// A held approval has not moved the phase: T2 applies it, and its own audit row says so.
				status: held ? PhaseStatus.in_review : nextStatus,
				tier: outcome.tier,
			},
			before: {
				approvedHours: project.approvedHours,
				grantUsd: project.grantUsd,
				status: statusFor(project, phase),
				tier: project.tier,
			},
			heldForT2: held,
			phase,
			submissionId: input.submissionId,
		},
		targetId: project.id,
		targetType: "ThemeProject",
	})

	// A design approval is what a kept build approval was waiting for. The design has committed, so this runs after it and cannot undo it. A held design approval has not been applied yet: T2 applies it, and the kept build waits for that (see `applyHeldApproval`).
	if (approving && phase === Phase.DESIGN && !held)
		await applyDeferredBuildApproval(project.id).catch(err =>
			console.error(`[review] deferred build approval for ${project.id} failed:`, err),
		)

	return outcome
}

/** What a kept decision holds: the decision as finalized, and what publishing it needs. */
interface DeferredDecision {
	input: FinalizeInput
	published: PublishedDecision
}

/** Checks the shape a kept decision was written in. Its fields are only as sound as the writer that stored them. */
function isDeferredDecision(value: unknown): value is DeferredDecision {
	return isRecord(value) && isRecord(value.input) && isRecord(value.published)
}

/**
 * Apply the build approval kept for a project, if there is one, now that its design is approved.
 *
 * A kept decision is removed once it applies, or once a refusal says it never will (the hand-in is gone or decided). A claim another reviewer holds keeps it for the next design approval, and so does any other failure.
 */
export async function applyDeferredBuildApproval(themeProjectId: string): Promise<void> {
	const build = await db.orm.public.PhaseSubmission.where({ phase: Phase.BUILD, resolvedAt: null, themeProjectId })
		.orderBy(sub => sub.createdAt.desc())
		.include("deferredApproval")
		.first()
	const kept = build?.deferredApproval
	if (!build || !kept) return
	if (!isDeferredDecision(kept.decision)) {
		console.error(`[review] deferred build approval ${kept.id} is not readable; removing it`)
		await db.orm.public.DeferredBuildApproval.where({ id: kept.id }).deleteAndCount()
		return
	}
	const { input, published } = kept.decision
	let outcome: FinalizeOutcome
	try {
		outcome = await finalizeReview({ ...input, submissionId: build.id })
	} catch (err) {
		if (err instanceof HttpError && err.code === "CLAIMED_BY_OTHER") return
		// Only a refusal that will never change drops the decision. A stale Hackatime figure, an unverified identity or a payout hold can all clear.
		if (
			err instanceof HttpError
			&& ["ALREADY_RESOLVED", "NOT_FOUND", "NOT_SUBMITTED", "PHASE_LOCKED"].includes(err.code)
		)
			await db.orm.public.DeferredBuildApproval.where({ id: kept.id }).deleteAndCount()
		throw err
	}
	await db.orm.public.DeferredBuildApproval.where({ id: kept.id }).deleteAndCount()
	// A held build approval is recorded here and waits for its own T2; its notice goes out then, not at the design's.
	if (outcome.held) await publishHeldApproval(outcome, published)
	else await publishReviewDecision(outcome, published)
}
