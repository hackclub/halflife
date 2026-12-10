import "server-only"

/**
 * The read side of the review platform – the queue and the review screen, in the shape the Fabricate review UI expects.
 *
 * Nothing here writes. Every decision, claim and hours change goes through the routes the console already uses (`/api/review/*`, `/api/admin/*`), so the platform cannot drift from the rules those enforce: nobody reviews their own work, a reviewer cannot raise a tier past the request, and so on.
 *
 * The queue lives in `queue-list`, the row shaping both share in `review-rows`, and the detail assembly in `review-detail`; this module is the facade those were split from, kept so every existing importer (and the RPC test mocks, which replace this path) keeps landing in the same place.
 */
export { getQueue, isReviewStatus } from "@/lib/review-platform/queue-list"
export { getReviewDetail } from "@/lib/review-platform/review-detail"
