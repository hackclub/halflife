import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { AuditAction, logAudit } from "@/lib/audit"
import { DEFAULT_GOAL_ID, type PrinterGoal, printerById } from "@/lib/config/printers"
import { THEME_COMPLETION_BONUS, themeLabel } from "@/lib/config/program"
import { ENTRY_TIER, getTierOrThrow, isTierId, steppedTierForHours, type Tier } from "@/lib/config/tiers"
import { lockUserCredit, reconcileGrant } from "@/lib/currency"
import {
	CoinBucket,
	HcbGrantCardStatus,
	LedgerKind,
	Phase,
	PhaseStatus,
	ReviewPass,
	ReviewResult,
	Theme,
} from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isIdentityVerified } from "@/lib/hca-profile"
import { buildCoinsFor, type CoinSplit, designCoinsFor, getHoursBreakdown, type HoursBreakdown } from "@/lib/hours"
import { assertPayoutAllowed } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { statusFor } from "@/lib/phase"
import { ensurePrinterAward } from "@/lib/printer"
import db, { type DbOrTx } from "@/lib/prisma8"
import { extensionUpdate } from "@/lib/review-extension"
import { type PublishedDecision, publishHeldApproval, publishReviewDecision } from "@/lib/review-publish"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

export interface FinalizeInput {
	/** Ari's `review.justification.deflation_reason`: why fewer hours were approved than claimed. */
	deflationReason?: string | null
	/**
	 * Whether a reviewer's numbers may exceed what the maker asked for: more hours than the phase logged, or a tier above the one requested.
	 *
	 * Off by default because Ari's approved hours are the review platform's own decision and are meant to replace Half Life's computed total outright. The console's decision route turns it on for a reviewer without `MANAGE_CREDIT`, so a REVIEW_SUBMISSIONS holder cannot mint coins or parts money for another account by writing a number above the claim.
	 */
	enforceClaimCeiling?: boolean
	/** Shown to the participant. */
	feedback: string
	/**
	 * Whether a return grants its maker a week to act on it. Left on for a live decision; turned off by a backlog replay (`reconcileAriDecisions`), which applies a months-old return now and must not reopen weeks long after the fact.
	 */
	grantExtension?: boolean
	grantUsdOverride?: number | null
	/**
	 * Whether an approval waits for T2 before it moves the phase, pays anything or tells the maker.
	 *
	 * The console sets this for every approval: the reviewer's decision is recorded and its numbers frozen, and `applyHeldApproval` applies them when an admin sends the row on at T2. Left off by callers that are not a maker-facing approval (the ledger verification script, and a base with no Airtable to send to), which apply immediately as before.
	 */
	holdForT2?: boolean
	/** Replaces the computed hours total outright. */
	hoursOverride?: number | null
	/** An approval's signed account in Fabricate's format, from the review screen (see lib/review-platform/justification). Null for Ari's decisions and for anything but an approval. */
	justification?: string | null
	/** A whole-project deflation's time (see `SubmissionReview.projectHours`). Only recorded: on an approval the route also sends it as `hoursOverride`, which is what pays. */
	projectHours?: number | null
	/** Internal note, never shown to the submitter; kept on the review and in the audit row. */
	reason?: string | null
	result: ReviewResult
	reviewerEmail: string | null
	/** Null when the decision was made by Ari, not by a Half Life user. */
	reviewerId: string | null
	reviewerName: string | null
	submissionId: string
	/**
	 * Ari's `review.justification.technical_features`: the reviewer's own account of what the project has that accounts for the hours. Kept on the review so the Airtable mirror and its backfills can put it in `Justification - Specific Technical Features` without replaying the webhook.
	 */
	technicalFeatures?: string | null
	/** Required on a design approval. */
	tier?: number | null
}

export interface FinalizeOutcome {
	approvedHours: number | null
	/** Coins this decision minted, by pot. Null when not approving. */
	coins: CoinSplit | null
	grantUsd: number | null
	/** True when an approval was recorded and frozen but not applied, because it waits for T2 (see `applyHeldApproval`). */
	held?: boolean
	phase: Phase
	printerQualified: boolean
	result: ReviewResult
	themeProjectId: string
	tier: number | null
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

	// Asked outside the transaction, because `isIdentityVerified` may call HCA and that must not hold the credit lock.
	if (approving && !(await isIdentityVerified(project.userId)))
		throw new HttpError(
			"NOT_VERIFIED",
			"This maker has not verified their identity. Ask them to verify at auth.hackclub.com before approving.",
		)

	const tier = tierForDecision(input, project, phase, approving)

	// Frozen before the snapshot read, so sessions created after it are not stamped as reviewed below.
	const snapshotAt = new Date()

	// The live Hackatime read is the one part of this that cannot happen inside the transaction: it is network I/O with a ten second timeout and two retries, so an interactive transaction would sit on a connection – and hold this maker's credit lock – for all of it. What it does is refresh the cache the decision then reads under the lock, so the number that ends up frozen is the fresh one.
	const live = await getHoursBreakdown(project.id, phase, { live: approving })
	assertHackatimeCurrent(input, approving, live)

	// A declined grant defaults to nothing: the maker asked for no parts money, so approving the design must not mint one behind their back. An explicit reviewer override still wins – setting a number there is a deliberate choice, not an accident.
	const grantUsd =
		approving && phase === Phase.DESIGN && tier
			? (input.grantUsdOverride ?? (submission.fundingDeclined ? 0 : getTierOrThrow(tier).grantUsd))
			: project.grantUsd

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
		const { approvedHours, breakdown } = await decisionHours(tx, input, project.id, phase, approving)

		// A tier's grant buys that tier's funded block of hours, so approved hours below the block step the tier down to the one they earn rather than paying a grant they cannot fund. Under every tier there is no parts grant at all. An explicit grant override is the reviewer's own number and is left alone, and the tier never steps up.
		const terms = stepTierForHours(input, phase, approving, { grantUsd, tier, tierDef }, approvedHours)

		if (approving && phase === Phase.DESIGN) await assertKeptGrantTerms(tx, project.id, terms)

		// Both phases mint coins, by different rules. A design pays out only above the hours its grant bought – a declined grant (or a zero override) buys none, so every hour pays. A build has no funded block, so every hour pays. Either way every coin is spendable on anything.
		const fundedHours = fundedHoursFor(terms)
		const decided: DecidedValues = {
			...terms,
			approvedHours,
			coins: coinsFor(phase, approving, approvedHours, terms.tier, fundedHours),
			fundedHours,
		}

		// Accept every unreviewed session at its claimed hours, so the per-session numbers stay consistent with the frozen total. Only sessions in the snapshot: one created after it was never counted in the frozen total.
		if (approving) await acceptUnreviewedSessions(tx, input, project.id, phase, snapshotAt)

		await createSubmissionReview(tx, input, decided, breakdown, goal, approving)

		await tx.orm.public.PhaseSubmission.where({ id: input.submissionId }).update({
			resolvedAt: formatDbTimestamp(new Date()),
			resolvedResult: input.result,
		})

		await tx.orm.public.ReviewClaim.where({ submissionId: input.submissionId }).deleteAndCount()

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

		await tx.orm.public.ThemeProject.where({ id: project.id }).update(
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

/** The project fields a decision reads and writes. */
export type DecisionProject = Pick<
	Models.public_ThemeProject,
	| "buildStatus"
	| "designStatus"
	| "grantUsd"
	| "id"
	| "requestedTier"
	| "submissionExtensionUntil"
	| "theme"
	| "tier"
	| "userId"
>

/**
 * A design un-approved with its grant kept still has that grant out, and no send path will pay it again. Re-approving it at other terms would leave the maker holding the old grant against a new tier: more than the tier pays, or less with nothing to top it up. So the re-approval is held to the tier and figure the grant was given at, which the un-approval left on the project, and changing them means cancelling the grant first. The cancelled card's spend is then netted off the new one.
 */
export async function assertKeptGrantTerms(
	tx: DbOrTx,
	themeProjectId: string,
	terms: { grantUsd: number | null; tier: number | null },
): Promise<void> {
	const liveCard = await tx.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId })
		.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
		.select("id")
		.first()
	const paidTopUp = liveCard
		? null
		: await tx.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
				.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
				.select("id")
				.first()
	if (!liveCard && !paidTopUp) return
	const kept = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("grantUsd", "tier").first()
	// No terms on file means nothing was kept: an older un-approval cleared them, and there is nothing to hold the decision to.
	if (!kept || kept.tier === null) return
	if (kept.tier === terms.tier && (kept.grantUsd ?? 0) === (terms.grantUsd ?? 0)) return
	throw new HttpError(
		"CONFLICT",
		`This design kept its Tier ${kept.tier} grant (${formatUsd(kept.grantUsd ?? 0)}) when it was un-approved, so it can only be approved again at that tier and grant. To change either, an admin has to cancel the grant on the Grant cards page first`,
	)
}

/** The tier and grant a decision settles on. A short-of-block approval can step the tier down. */
interface TierTerms {
	grantUsd: number | null
	tier: number | null
	tierDef: Tier | null
}

/** What a decision freezes and pays, once its hours and tier are settled inside the transaction. */
export interface DecidedValues extends TierTerms {
	approvedHours: number | null
	coins: CoinSplit | null
	fundedHours: number
}

interface DecisionHours {
	approvedHours: number | null
	breakdown: HoursBreakdown
}

/** The columns a decision writes on its project. */
interface ProjectDecisionUpdate {
	approvedHours?: number | null
	approvedHoursAt?: string
	buildCoins?: number | null
	buildReviewComments?: string
	buildReviewedAt?: string
	buildReviewedById?: string | null
	buildStatus?: PhaseStatus
	designApprovedHours?: number | null
	designApprovedHoursAt?: string
	designBankedCoins?: number | null
	designReviewComments?: string
	designReviewedAt?: string
	designReviewedById?: string | null
	designSpendableCoins?: number | null
	designStatus?: PhaseStatus
	grantEmittedAt?: string
	grantUsd?: number | null
	submissionExtensionUntil?: string
	tier?: number | null
}

/**
 * The tier a decision is made under. A design approval takes the reviewer's choice, or the maker's request when there is none; any other decision keeps the project's own tier.
 */
function tierForDecision(
	input: FinalizeInput,
	project: DecisionProject,
	phase: Phase,
	approving: boolean,
): number | null {
	if (!approving || phase !== Phase.DESIGN) return project.tier
	// The tier's dollars are parts money, so the decision lands here – before the participant starts building – not at build approval. A reviewer who did not name one leaves the maker's request standing; `tier` can hold a value written before any decision (imported rows do), so it is the last resort rather than the first.
	const chosen = input.tier ?? project.requestedTier ?? project.tier
	if (!isTierId(chosen)) throw new HttpError("VALIDATION_FAILED", "Assign a funding tier when approving a design")
	// A tier is parts money, and raising it raises the grant without touching the hours. A reviewer may lower or keep the maker's request, but only `MANAGE_CREDIT` may go above it. With no request on file the cap is Tier 1 – the entry tier, priced for a first project – rather than nothing at all, which is the hole this closes: the check is skipped only when there is no ceiling to apply, and there is always one. A project that already carries a tier (imported rows) keeps that as its ceiling, so a re-approval does not strand it below what it was given.
	const ceiling = project.requestedTier ?? project.tier ?? ENTRY_TIER.id
	if (input.enforceClaimCeiling && chosen > ceiling)
		throw new HttpError(
			"FORBIDDEN",
			"Raising the tier above what the maker requested requires the MANAGE_CREDIT permission",
		)
	return chosen
}

function assertHackatimeCurrent(input: FinalizeInput, approving: boolean, live: HoursBreakdown): void {
	// A reviewer (human or Ari) who supplied the hours explicitly has already covered the underpayment risk that a stale Hackatime reading creates, so staleness must not block a decision that does not depend on the live value.
	if (approving && (input.hoursOverride === null || input.hoursOverride === undefined) && live.hackatimeStale)
		// Refusing here is the point: stasis's client returns 0 on a Hackatime timeout and that zero flows into the grant row, silently underpaying someone with no trace.
		throw new HttpError(
			"HACKATIME_STALE",
			"Hackatime data could not be refreshed. Retry, or set an explicit hours override.",
		)
	// Unknown overlap is the same shape of risk on the other side: lapse-covered seconds may sit inside the Hackatime total and nothing measured them out. Heartbeats over a recording nobody attached are not evidence a reviewer can decide on, so the approval waits – for the recording to be windowed and measured, or for a reviewer to set the hours explicitly.
	if (approving && (input.hoursOverride === null || input.hoursOverride === undefined) && live.hackatimeOverlapUnknown)
		throw new HttpError(
			"HACKATIME_OVERLAP_UNKNOWN",
			"Hackatime overlap with timelapse recordings could not be checked. Attach the recording to a journal entry or retry, or set an explicit hours override.",
		)
}

/**
 * Re-read the submission and its claim under the credit lock, so a revert, an un-approval, a reopen or another reviewer's claim that committed since the page loaded cannot slip past.
 */
async function assertDecisionStillOpen(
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

/**
 * The hours a decision approves: the reviewer's own number, or the logged total read under the lock.
 */
async function decisionHours(
	tx: DbOrTx,
	input: FinalizeInput,
	themeProjectId: string,
	phase: Phase,
	approving: boolean,
): Promise<DecisionHours> {
	// The hours, read under the lock rather than before it. The hours-approval route takes this same lock before it rewrites a session or a link, so a batch that rewrote them while this decision was waiting for Hackatime is already in this read, and one still waiting cannot commit until this decision has. The total the decision freezes is the total the rows hold at the moment it is made.
	const breakdown = await getHoursBreakdown(themeProjectId, phase, { client: tx })
	// Hours are coins: one approved hour mints five of them, and the design tier's funded block is measured against the same number. A reviewer may cut the claimed total, but paying above what was logged is a credit decision – otherwise REVIEW_SUBMISSIONS quietly carries the authority MANAGE_CREDIT withholds, up to MAX_APPROVED_HOURS per phase plus the grant that tier buys.
	if (
		approving
		&& input.enforceClaimCeiling
		&& input.hoursOverride !== null
		&& input.hoursOverride !== undefined
		&& input.hoursOverride > breakdown.computedTotal
	)
		throw new HttpError("FORBIDDEN", "Approving more hours than were logged requires the MANAGE_CREDIT permission")
	const approvedHours = approving ? (input.hoursOverride ?? breakdown.computedTotal) : null
	return { approvedHours, breakdown }
}

/**
 * Step a design's tier down when its approved hours fall short of the funded block the tier's grant bought. Every other decision keeps its terms.
 */
function stepTierForHours(
	input: FinalizeInput,
	phase: Phase,
	approving: boolean,
	terms: TierTerms,
	approvedHours: number | null,
): TierTerms {
	const { grantUsd, tier } = terms
	if (
		approving
		&& phase === Phase.DESIGN
		&& tier
		&& (grantUsd ?? 0) > 0
		&& (input.grantUsdOverride === null || input.grantUsdOverride === undefined)
		&& (approvedHours ?? 0) < getTierOrThrow(tier).fundingHours
	) {
		const next = steppedTierForHours(tier, approvedHours ?? 0)
		if (next === null) return { grantUsd: 0, tier, tierDef: getTierOrThrow(tier) }
		return { grantUsd: getTierOrThrow(next).grantUsd, tier: next, tierDef: getTierOrThrow(next) }
	}
	return terms
}

/** The hours a design's grant bought, or none when the grant is zero or declined. */
const fundedHoursFor = (terms: TierTerms): number =>
	(terms.grantUsd ?? 0) > 0 && terms.tier ? getTierOrThrow(terms.tier).fundingHours : 0

/** The coins a decision mints, by pot. Null when not approving, and for a design with no tier to measure against. */
function coinsFor(
	phase: Phase,
	approving: boolean,
	approvedHours: number | null,
	tier: number | null,
	fundedHours: number,
): CoinSplit | null {
	if (!approving || approvedHours === null) return null
	if (phase !== Phase.DESIGN) return buildCoinsFor(approvedHours)
	return tier ? designCoinsFor(tier, approvedHours, { fundedHours }) : null
}

async function acceptUnreviewedSessions(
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
async function createSubmissionReview(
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

/**
 * The project columns a decision writes: the phase's review, its status and, on an approval, its hours and coins.
 */
export function projectDecisionUpdate(
	input: FinalizeInput,
	project: DecisionProject,
	phase: Phase,
	nextStatus: PhaseStatus,
	approving: boolean,
	decided: DecidedValues,
): ProjectDecisionUpdate {
	const nowText = formatDbTimestamp(new Date())
	const { approvedHours, coins, grantUsd, tier } = decided
	return {
		...(phase === Phase.DESIGN
			? {
					designReviewComments: input.feedback,
					designReviewedAt: nowText,
					designReviewedById: input.reviewerId,
					designStatus: nextStatus,
					...(approving
						? {
								designApprovedHours: approvedHours,
								designApprovedHoursAt: nowText,
								designBankedCoins: coins?.banked ?? null,
								designSpendableCoins: coins?.spendable ?? null,
								grantEmittedAt: nowText,
								grantUsd,
								tier,
							}
						: {}),
				}
			: {
					buildReviewComments: input.feedback,
					buildReviewedAt: nowText,
					buildReviewedById: input.reviewerId,
					buildStatus: nextStatus,
					...(approving
						? {
								approvedHours,
								approvedHoursAt: nowText,
								// Spendable only: the banked half is reconciled through the ledger's BUILD_BANKED_HOURS rows, not this display field.
								buildCoins: coins?.spendable ?? null,
							}
						: {}),
				}),
		// A return is the one state a maker is expected to act on, so it carries the time to act: a week from the return, on the project rather than the account, so only this project's week reopens. A backlog replay turns this off with the notice it also skips.
		...(input.result === ReviewResult.RETURNED && input.grantExtension !== false ? extensionUpdate(project) : {}),
	}
}

/**
 * The design's two credit kinds, each reconciled to the target the decision sets.
 */
export async function reconcileDesignCredit(
	tx: DbOrTx,
	input: FinalizeInput,
	project: DecisionProject,
	approving: boolean,
	decided: DecidedValues,
): Promise<void> {
	const { approvedHours, coins, fundedHours, tier, tierDef } = decided
	// The legacy locked half and the spendable half are separate kinds, so an un-approval can zero each one independently and neither has to work out which share of a combined number was its own. New approvals always target zero for the locked half – every coin is spendable now – which also migrates an old approval to the single pot the next time it is re-decided, with no change to its total.
	await reconcileGrant(tx, {
		bucket: CoinBucket.BANKED,
		createdById: input.reviewerId,
		kind: LedgerKind.DESIGN_BANKED_HOURS,
		note:
			approving && tierDef
				? fundedHours === 0
					? `${approvedHours}h approved with no parts grant: every hour pays, ${coins?.spendable ?? 0} coins spendable`
					: `${approvedHours}h approved: ${fundedHours}h funded at $${tierDef.grantUsd}, ${coins?.spendable ?? 0} coins spendable`
				: "Design approval withdrawn",
		target: approving ? (coins?.banked ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.DESIGN_EXCESS_HOURS,
		note:
			approving && tierDef
				? fundedHours === 0
					? "Every approved hour, spendable on anything (no parts grant)"
					: `Hours beyond Tier ${tier}'s ${fundedHours}h funded, spendable on anything`
				: "Design approval withdrawn",
		target: approving ? (coins?.spendable ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
}

/**
 * The build's three credit kinds, each reconciled to the target the decision sets.
 */
export async function reconcileBuildCredit(
	tx: DbOrTx,
	input: FinalizeInput,
	project: DecisionProject,
	approving: boolean,
	decided: DecidedValues,
): Promise<void> {
	const { approvedHours, coins } = decided
	// Two kinds for the same reason as a design approval: reconcileGrant sums by kind, so folding the legacy locked half into the spendable kind would reconcile each against the other's running total. New approvals target zero for the locked half.
	await reconcileGrant(tx, {
		bucket: CoinBucket.BANKED,
		createdById: input.reviewerId,
		kind: LedgerKind.BUILD_BANKED_HOURS,
		note: approving ? `${approvedHours}h of build work, all spendable` : "Build approval withdrawn",
		target: approving ? (coins?.banked ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.BUILD_HOURS,
		note: approving ? `${approvedHours}h of build work, spendable on anything` : "Build approval withdrawn",
		target: approving ? (coins?.spendable ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.THEME_COMPLETION_BONUS,
		// The maker reads this note in their coin history, so it names the week the way they see it.
		note: `${themeLabel(project.theme)} shipped`,
		// Season themes only: warm-up projects are pre-season practice, not a shipped theme, and paying the completion bonus on them mints 25 coins per warm-up hand-in.
		target: approving && project.theme !== Theme.WARMUP ? THEME_COMPLETION_BONUS : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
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
 * A kept decision is removed once it applies, or once a refusal says it never will (the hand-in is gone or decided). A claim another reviewer holds keeps it for the next design approval, and so does a failure that is not a refusal.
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
		if (err instanceof HttpError) await db.orm.public.DeferredBuildApproval.where({ id: kept.id }).deleteAndCount()
		throw err
	}
	await db.orm.public.DeferredBuildApproval.where({ id: kept.id }).deleteAndCount()
	// A held build approval is recorded here and waits for its own T2; its notice goes out then, not at the design's.
	if (outcome.held) await publishHeldApproval(outcome, published)
	else await publishReviewDecision(outcome, published)
}
