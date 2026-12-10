import "server-only"

/**
 * Fabricate's Robert and Spork integrations, on Half Life's data. Both live in Telescreen (telescreen.hackclub.com), Hack Club's fraud review cockpit.
 *
 * Robert is the fraud review: every project is sent as a hardware journal when it is handed in (and again on approval, so the journal stays current), one Robert project per Half Life project under `halflife-project-<id>`. Its trust score and outcome come back through `/api/integrations/robert/webhook` and the `telescreen-sync` job. A project approved here with a score of 8 or more is approved in Robert automatically, one rejected here with nothing approved is rejected there, and anything else waits for an admin on the review screen's Robert card.
 *
 * Spork finds near-identical KiCad boards and STEP models in other repos. Robert runs it on what it is sent; it is also called directly on every hand-in, one screen at a time, and the result shows on the review screen's Spork card, where a reviewer can mark the flag real or false.
 *
 * Everything is kept on one `TelescreenCheck` row per project. Evidence for the reviewer, never a decision: nothing here touches a review.
 */

export { findUnchecked, telescreenForReview } from "@/lib/telescreen-read"
export {
	applyRobertWebhook,
	recordRobertOutcome,
	refreshFromRobert,
	submitToRobert,
	syncRobert,
	validRobertSignature,
} from "@/lib/telescreen-robert"
export type { SporkVerdict } from "@/lib/telescreen-schema"
export { SPORK_VERDICTS } from "@/lib/telescreen-schema"
export { isRobertConfigured, isSporkConfigured, TelescreenError } from "@/lib/telescreen-shared"
export { SPORK_TIMEOUT_MS, screenWithSpork, setSporkVerdict } from "@/lib/telescreen-spork"
