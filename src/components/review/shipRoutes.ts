import type { Route } from "next"

/** Half Life's redirect to the maker's Telescreen profile (lib/review-platform/telescreen). */
export const telescreenHref = (submissionId: string): Route<`/api/reviews/${string}/telescreen`> =>
	`/api/reviews/${encodeURIComponent(submissionId)}/telescreen`

/**
 * Where moving on from a ship goes: the next one, which `?claim` has claim itself on arrival (see `useClaimOnArrival`) so a run of reviews needs no "Claim review" between them, or the queue when there is none.
 *
 * `queueQuery` is the queue filters the run started from (see lib/review-platform/queue-filters), carried on so the ship after that is picked within them too.
 */
export const nextShipHref = (
	nextId: string | null,
	queueQuery: string,
): Route<`/reviews/${string}?claim${string}`> | Route =>
	nextId ? `/reviews/${nextId}?claim${queueQuery ? `&${queueQuery}` : ""}` : queueHref(queueQuery)

/** A ship on the review screen, carrying the queue filters so skipping or moving on from it stays within them. */
export const shipHref = (id: string, queueQuery: string): Route<`/reviews/${string}`> =>
	`/reviews/${id}${queueQuery ? `?${queueQuery}` : ""}`

export const queueHref = (queueQuery: string): Route => (queueQuery ? `/reviews?${queueQuery}` : "/reviews")

/**
 * Rewrites the address without a navigation, and tells Next's router about it.
 *
 * Next only picks up a `replaceState` whose state is not its own, so passing `history.state` on would leave the router on the old address: the next `router.refresh()` – a claim runs one – puts that address back, and a refresh that falls back to a full page load loads it.
 */
export const replaceAddress = (url: URL): void => history.replaceState(null, "", url)
