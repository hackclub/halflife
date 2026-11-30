import type { OfflinePack, Outbox } from "@/components/review/offline/store"
import type { ReviewDetail } from "@/lib/review-platform/types"

// Far enough ahead that the screen treats the review as held by you for as long as you're offline. The real claim is taken when the review is sent.
export const OFFLINE_CLAIM_UNTIL = "2999-01-01T00:00:00.000Z"

/** The downloaded detail as the offline screen shows it: held by you, with "next" being the next downloaded submission you haven't decided. */
export function offlineDetail(detail: ReviewDetail, packs: OfflinePack[], outbox: Outbox): ReviewDetail {
	const open = packs.filter(pack => pack.status === "ready" && !outbox[pack.id]?.decision)
	const index = open.findIndex(pack => pack.id === detail.ship.id)
	const next =
		open.slice(index + 1).find(pack => pack.id !== detail.ship.id) ?? open.find(pack => pack.id !== detail.ship.id)
	return {
		...detail,
		nextId: next?.id ?? null,
		// A pack downloaded before "Flags & notes" has no notes.
		notes: detail.notes ?? [],
		ship: {
			...detail.ship,
			claimExpiresAt: detail.ship.status === "pending" ? OFFLINE_CLAIM_UNTIL : null,
			claimedByViewer: detail.ship.status === "pending",
			claimerName: null,
		},
	}
}
