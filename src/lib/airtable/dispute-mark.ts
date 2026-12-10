import { YSWS_DISPUTE_STATUS } from "@/lib/airtable/schema"
import { ReviewDisputeOutcome } from "@/lib/enums"

/** What a dispute says on its phase's Airtable row: where it stands, and when the maker raised it. */
export interface DisputeMark {
	raisedAt: Date
	status: string
}

/** The parts of a dispute the row needs. `resolvedAt` is null while the dispute is open. */
export interface DisputeState {
	createdAt: Date
	outcome: string | null
	resolvedAt: Date | null
}

/**
 * The mark a dispute leaves on its row.
 *
 * A dispute is open until a reviewer closes it. Once closed it reads `Upheld` when the reviewer sent the hand-in back for a fresh review, `Returned` when a rejection was returned for changes, `Superseded` when the phase had already moved on past the disputed decision, and `Stood` when the decision was left in place. Pure so the live mirror and the backfill read a dispute the same way, and a test can pin the states without a base or a database.
 */
export function disputeMarkFor(dispute: DisputeState): DisputeMark {
	return { raisedAt: dispute.createdAt, status: disputeStatusFor(dispute) }
}

function disputeStatusFor(dispute: DisputeState): string {
	if (dispute.resolvedAt === null) return YSWS_DISPUTE_STATUS.open
	if (dispute.outcome === ReviewDisputeOutcome.upheld) return YSWS_DISPUTE_STATUS.upheld
	if (dispute.outcome === ReviewDisputeOutcome.returned) return YSWS_DISPUTE_STATUS.returned
	if (dispute.outcome === ReviewDisputeOutcome.superseded) return YSWS_DISPUTE_STATUS.superseded
	return YSWS_DISPUTE_STATUS.stood
}
