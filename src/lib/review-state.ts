import type { PhaseStatus } from "@/lib/enums"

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

/** The badge tone for the same five states on the disputes screens. In review takes the sky the platform marks a held phase with, so it no longer reads as one with returned for changes, which keeps the orange that asks the maker to act. */
export const DISPUTE_PHASE_STATUS_TONE: { [_ in PhaseStatus]: "danger" | "info" | "muted" | "success" | "warning" } = {
	approved: "success",
	draft: "muted",
	in_review: "info",
	rejected: "danger",
	update_requested: "warning",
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
