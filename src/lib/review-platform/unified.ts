import "server-only"

/**
 * T2: the admin's look at a website approval before it goes to the unified database – Fabricate's `Admin::UnifiedReviewsController` and `AirtableFieldMapper`, on Half Life's row.
 *
 * A website approval is decided at T1 and applied here: the phase moves to `approved`, the frozen hours, coins and grant land, and the row is written to the YSWS base. Nothing sends it on until an admin has checked the fields the unified database receives – who the maker is, where to ship to, the hours and the justification – corrected any of them, and approved it here, which writes the row's `Approved` status and ticks `Automation - Submit to Unified YSWS`. Grant cards wait on the row reaching the unified database (see `readUnifiedSubmitted`), so this is also the step a funded design waits on.
 *
 * Ari's decisions are not part of it: Ari has its own second pass, and those rows are still sent on by hand in the base.
 */

export { getUnifiedReview } from "@/lib/review-platform/unified-detail"
export { listUnified } from "@/lib/review-platform/unified-list"
export type { UnifiedQueueFilters } from "@/lib/review-platform/unified-queue"
export { unifiedQueue } from "@/lib/review-platform/unified-queue"
export type { UnifiedSaveInput } from "@/lib/review-platform/unified-save"
export { saveUnifiedReview } from "@/lib/review-platform/unified-save"
