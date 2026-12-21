import type { Phase, PhaseStatus, ReviewPass, ReviewResult } from "@/lib/enums"

/**
 * How a review state is said and shown, in one place.
 *
 * The projects grid and the project page both read it, so a card and the page it opens can never disagree about what "needs changes" looks like. Pure, so both server and client components can name it.
 */

export type ReviewTone = "line" | "sky" | "teal" | "orange" | "coral"

/** The one state a project is in, for the single status its card shows and the one slice it occupies in a project count. */
export type ProjectReviewState = "approved" | "changes" | "not_started" | "pending" | "rejected"

/**
 * Where a project stands, as one state rather than one per phase.
 *
 * Attention wins: something rejected or sent back is what the maker needs to see first, then a phase under review. Otherwise it follows the current phase – the build once it has started, the design until then – so a design that passed while the build has not begun still reads as approved. The projects grid colours a card from this, and the admin overview counts each project in exactly one slice of it, so a project can never appear in two states at once.
 */
export function projectReviewState(design: PhaseStatus, build: PhaseStatus): ProjectReviewState {
	const phases = new Set([design, build])
	if (phases.has("rejected")) return "rejected"
	if (phases.has("update_requested")) return "changes"
	if (phases.has("in_review")) return "pending"
	const current = build === "draft" ? design : build
	return current === "approved" ? "approved" : "not_started"
}

/**
 * Where a project stands, as one colour for its card.
 *
 * The tone is `projectReviewState`'s state, so a card and any count built on the same state cannot disagree about which slice the project is in.
 */
export function reviewTone(design: PhaseStatus, build: PhaseStatus): ReviewTone {
	switch (projectReviewState(design, build)) {
		case "rejected":
			return "coral"
		case "changes":
			return "orange"
		case "pending":
			return "sky"
		case "approved":
			return "teal"
		case "not_started":
			return "line"
	}
}

/** Plain words, not the enum. */
export const REVIEW_STATUS_TEXT: { [_ in PhaseStatus]: string } = {
	approved: "approved",
	draft: "not started",
	in_review: "in review",
	rejected: "rejected",
	update_requested: "needs changes",
}

/**
 * The same five states as the disputes screens word them, where one has to be told apart from the other as the decision a maker was handed.
 *
 * The console's own `statusLabel` says "update requested" and `REVIEW_STATUS_TEXT` says "needs changes"; a reviewer settling a dispute is reading the phase against the review the maker challenged, so it says what happened to it: the review returned it, or rejected it. Both disputes screens read this map, so the queue and the dispute it opens cannot disagree.
 */
export const DISPUTE_PHASE_STATUS_TEXT: { [_ in PhaseStatus]: string } = {
	approved: "approved",
	draft: "not submitted",
	in_review: "in review",
	rejected: "rejected",
	update_requested: "returned for changes",
}

/** One review, as far as it can be told apart as a provisional approval: the fields `waitingApprovals` in the T2 queue reads. */
export interface ProvisionalApprovalReview {
	invalidated: boolean
	pass: ReviewPass
	result: ReviewResult
	reviewerId: string | null
	unifiedApprovedAt: string | null
}

/** One review, as far as the latest-final-result reading needs it: when it landed and whether it still stands. */
export interface LatestFinalReview {
	createdAt: Date
	invalidated: boolean
	pass: ReviewPass
	result: ReviewResult
	reviewerId: string | null
}

/**
 * The result of a phase's newest standing final website review, or null when it has had none.
 *
 * Invalidated reviews are overturned and first-pass and reviewer-less (Ari) reviews are not T1 decisions, so none of those count: the newest review that still stands is the T1 decision the phase is currently carrying.
 */
export function latestFinalResult(reviews: readonly LatestFinalReview[]): ReviewResult | null {
	const [latest] = reviews
		.filter(review => !review.invalidated && review.pass === "FINAL" && review.reviewerId !== null)
		.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
	return latest?.result ?? null
}

/** Which stage a website approval has reached: decided by the T1 reviewer, or since sent on at T2. */
export type ApprovalStage = "T1" | "T2"

/**
 * Which stage an approval has reached, for naming it where it is read.
 *
 * A website reviewer's standing final approval is the T1 decision; once an admin sends it on at T2 its unified stamp is set and it is also a T2 approval. Ari's approvals carry no reviewer account and a `FIRST`-pass approval never reaches either stage, so neither has one and both read plainly as approved. Invalidation is not consulted: the stage says how far the approval got, and the entry's own overturned styling says it no longer stands.
 */
export function approvalStage(review: ProvisionalApprovalReview): ApprovalStage | null {
	if (review.pass !== "FINAL" || review.result !== "APPROVED" || review.reviewerId === null) return null
	return review.unifiedApprovedAt === null ? "T1" : "T2"
}

/**
 * Whether a phase in review is carrying a provisional (T1) approval: a website reviewer's final approval, still standing, that no admin has applied at T2 yet.
 *
 * The console records such an approval and resolves its hand-in but leaves the phase `in_review` until T2 (see `holdForT2` in lib/review-finalize), so the phase status alone cannot tell a fresh hand-in awaiting its first review from one already decided at T1. The same test `waitingApprovals` uses for the T2 queue, so a dispute and the queue cannot disagree about which approvals are waiting. A legacy approval applied at T1 is already `approved`, and Ari's carry no reviewer account, so neither reads as provisional here.
 */
export function isProvisionalApproval(
	phaseStatus: PhaseStatus,
	reviews: readonly ProvisionalApprovalReview[],
): boolean {
	if (phaseStatus !== "in_review") return false
	return reviews.some(review => !review.invalidated && approvalStage(review) === "T1")
}

/**
 * A phase status as the disputes screens say it, with the T1 outcome beside an `in_review` it hides behind.
 *
 * Each in-review suffix names a different state, so no two badges carry the same text in different colours: a held T1 approval awaiting T2, a standing T1 rejection awaiting T2, and a resubmission awaiting a fresh review after a T1 return. A first hand-in with no standing T1 decision keeps the plain text.
 */
export function disputePhaseStatusText(
	phaseStatus: PhaseStatus,
	provisionalApproval: boolean,
	latestResult: ReviewResult | null,
): string {
	const text = DISPUTE_PHASE_STATUS_TEXT[phaseStatus]
	if (phaseStatus !== "in_review") return text
	if (provisionalApproval) return `${text} · T1 approval`
	if (latestResult === "REJECTED") return `${text} · T1 rejection`
	if (latestResult === "RETURNED") return `${text} · resubmitted`
	return text
}

/** One hand-in, as far as a dispute timeline needs to place it: when it landed and which phase it was for. */
export interface DisputeHandIn {
	createdAt: Date
	id: string
	phase: Phase
}

/**
 * The decision a maker disputed: the newest final review of the hand-in that was not an approval, from before they opened the dispute. A send-back can invalidate it, but it is still the review they disputed.
 */
export const findDisputedReview = <T extends { createdAt: Date; pass: string; result: string }>(
	reviews: readonly T[],
	openedAt: Date,
): T | undefined =>
	reviews
		.filter(
			review =>
				review.pass === "FINAL" && review.result !== "APPROVED" && review.createdAt.getTime() <= openedAt.getTime(),
		)
		.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]

/** One hand-in folded into a dispute timeline at its own time: a later hand-in reads as a resubmission, an earlier one as the original hand-in. */
export interface DisputeResubmission {
	at: number
	id: string
	label: string
}

/**
 * A dispute's same-phase hand-ins other than the one being disputed, for the timeline markers.
 *
 * Taken from the submissions themselves, never from their reviews: a resubmission still awaiting its first review has no review row, and a list derived from reviews drops it, leaving the disputed decision looking like the last thing that happened while the phase sits in review on the new hand-in.
 */
export const disputeResubmissions = (
	submissions: readonly DisputeHandIn[],
	phase: Phase,
	current: DisputeHandIn,
): DisputeResubmission[] =>
	submissions
		.filter(handIn => handIn.phase === phase && handIn.id !== current.id)
		.map(handIn => ({
			at: handIn.createdAt.getTime(),
			id: handIn.id,
			label: handIn.createdAt > current.createdAt ? "resubmitted" : "handed in",
		}))

/** The badge tone for the same five states on the disputes screens. In review takes the sky the platform marks a held phase with, so it no longer reads as one with returned for changes, which keeps the orange that asks the maker to act. */
export const DISPUTE_PHASE_STATUS_TONE: { [_ in PhaseStatus]: "danger" | "info" | "muted" | "success" | "warning" } = {
	approved: "success",
	draft: "muted",
	in_review: "info",
	rejected: "danger",
	update_requested: "warning",
}

/**
 * The badge tone for a phase status on the disputes screens, coloured by the T1 outcome its text names.
 *
 * A held T1 approval takes the success tone (the palette's teal ink, greenish-blue) and a standing T1 rejection the reddish-blue violet, so the two awaiting-T2 states read apart at a glance. A resubmission after a T1 return takes the light-yellow gold tone, distinct from both and from the sky of a first hand-in still awaiting its first decision.
 */
export function disputePhaseStatusBadgeTone(
	phaseStatus: PhaseStatus,
	provisionalApproval: boolean,
	latestResult: ReviewResult | null,
): "danger" | "gold" | "info" | "muted" | "success" | "violet" | "warning" {
	if (phaseStatus !== "in_review") return DISPUTE_PHASE_STATUS_TONE[phaseStatus]
	if (provisionalApproval) return "success"
	if (latestResult === "REJECTED") return "violet"
	if (latestResult === "RETURNED") return "gold"
	return "info"
}

/**
 * How long a hand-in has been waiting, in whole days handed in, said plainly.
 *
 * The count is made where the hand-in is read (server-side, against its submitted-at) and only the wording lives here, so the project page and any other surface naming a wait cannot disagree about what "6 days" means.
 */
export function waitingLabel(days: number): string {
	if (days <= 0) return "waiting less than a day"
	if (days === 1) return "waiting 1 day"
	return `waiting ${days} days`
}

/**
 * How big the review queue is, in projects still waiting.
 *
 * The maker's own place in it is deliberately not said: a position promises an order reviewers may not keep (re-reviews, claims, kinds), while the queue's size is a plain fact that sets expectations either way.
 */
export function queueLabel(projects: number): string {
	if (projects === 1) return "1 project in the review queue"
	return `${projects} projects in the review queue`
}

/** Tailwind background for a state's dot, in the platform's own state colours. */
export const REVIEW_STATUS_DOT: { [_ in PhaseStatus]: string } = {
	approved: "bg-teal",
	draft: "bg-line-strong",
	in_review: "bg-sky",
	rejected: "bg-coral",
	update_requested: "bg-orange",
}

/** The platform `Chip` tone for a state. */
export function reviewChipTone(status: PhaseStatus): "sky" | "teal" | "gold" | "coral" | "muted" {
	switch (status) {
		case "approved":
			return "teal"
		case "in_review":
			return "sky"
		case "update_requested":
			return "gold"
		case "rejected":
			return "coral"
		case "draft":
			return "muted"
		default:
			return "muted"
	}
}
