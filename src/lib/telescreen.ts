import "server-only"

/**
 * Spork, Telescreen's copy check (telescreen.hackclub.com, Hack Club's fraud review cockpit). It finds near-identical KiCad boards and STEP models in other repos. It is called directly on every hand-in, one screen at a time, the `telescreen-sync` job screens what was missed, and the result shows on the review screen's Spork card, where a reviewer can mark the flag real or false.
 *
 * Projects used to go through Robert, Telescreen's fraud review, which ran Spork on them. It stopped taking hardware in December 2026. Nothing is sent there any more, but what it found before then is still shown.
 *
 * Everything is kept on one `TelescreenCheck` row per project. Evidence for the reviewer, never a decision: nothing here touches a review.
 */

export { findUnchecked, telescreenForReview } from "@/lib/telescreen-read"
export type { SporkVerdict } from "@/lib/telescreen-schema"
export { SPORK_VERDICTS } from "@/lib/telescreen-schema"
export { isSporkConfigured, TelescreenError } from "@/lib/telescreen-shared"
export { SPORK_TIMEOUT_MS, screenWithSpork, setSporkVerdict } from "@/lib/telescreen-spork"
