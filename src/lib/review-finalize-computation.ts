import "server-only"
import { ENTRY_TIER, getTierOrThrow, isTierId, steppedTierForHours } from "@/lib/config/tiers"
import { Phase, type PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { buildCoinsFor, type CoinSplit, designCoinsFor, type HoursBreakdown } from "@/lib/hours"
import { extensionUpdate } from "@/lib/review-extension"
import type { DecidedValues, DecisionProject, FinalizeInput, TierTerms } from "@/lib/review-finalize-types"
import { formatDbTimestamp } from "@/lib/time"

/** The columns a decision writes on its project. */
export interface ProjectDecisionUpdate {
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
export function tierForDecision(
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

export function assertHackatimeCurrent(
	input: Pick<FinalizeInput, "hoursOverride">,
	approving: boolean,
	live: HoursBreakdown,
): void {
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
	// The pair unknown is the same shape across phases: BUILD carries seconds DESIGN also counts, and nothing
	// measured the shared stretch out. The live read above measures it fresh, so this fires only when that
	// measurement could not be made – the approval waits, or a reviewer sets the hours explicitly.
	if (
		approving
		&& (input.hoursOverride === null || input.hoursOverride === undefined)
		&& live.hackatimePairOverlapUnknown
	)
		throw new HttpError(
			"HACKATIME_PAIR_OVERLAP_UNKNOWN",
			"The stretch of Hackatime time both phases count could not be measured apart. Retry, or set an explicit hours override.",
		)
}

/** A declined grant defaults to nothing: the maker asked for no parts money, so approving the design must not mint one behind their back. An explicit reviewer override still wins – setting a number there is a deliberate choice, not an accident. */
export const designGrantFor = (
	input: Pick<FinalizeInput, "grantUsdOverride">,
	submission: { fundingDeclined: boolean },
	tier: number,
): number => input.grantUsdOverride ?? (submission.fundingDeclined ? 0 : getTierOrThrow(tier).grantUsd)

/**
 * Step a design's tier down when its approved hours fall short of the funded block the tier's grant bought. Every other decision keeps its terms.
 */
export function stepTierForHours(
	input: Pick<FinalizeInput, "grantUsdOverride">,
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
export const fundedHoursFor = (terms: TierTerms): number =>
	(terms.grantUsd ?? 0) > 0 && terms.tier ? getTierOrThrow(terms.tier).fundingHours : 0

/** The coins a decision mints, by pot. Null when not approving, and for a design with no tier to measure against. */
export function coinsFor(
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
