import type { Models } from "@/app/generated/prisma8/contract.d"
import type { Tier } from "@/lib/config/tiers"
import type { Phase, ReviewResult } from "@/lib/enums"
import type { CoinSplit } from "@/lib/hours"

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

/** The tier and grant a decision settles on. A short-of-block approval can step the tier down. */
export interface TierTerms {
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
