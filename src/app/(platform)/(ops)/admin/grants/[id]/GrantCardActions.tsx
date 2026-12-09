"use client"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { HcbGrantCardStatus } from "@/lib/enums"
import { rpc } from "@/lib/rpc/client"

/**
 * The per-card actions on the batch page: reconcile an ambiguous attempt against HCB, or cancel a live grant.
 *
 * A client component because the actions are typed RPC calls (functions cannot cross from the server page), while the buttons themselves keep `ActionButton`'s confirm-and-refresh behaviour.
 */
export function GrantCardActions({
	cardId,
	hasGrant,
	status,
}: {
	cardId: string
	hasGrant: boolean
	status: HcbGrantCardStatus
}) {
	return (
		<>
			{status === HcbGrantCardStatus.AMBIGUOUS || status === HcbGrantCardStatus.FAILED ? (
				<ActionButton
					action={() => rpc.admin.grantCards.reconcileCard({ id: cardId })}
					label="Check HCB"
					pendingLabel="Checking…"
				/>
			) : null}
			{hasGrant && status !== HcbGrantCardStatus.CANCELED && status !== HcbGrantCardStatus.RETURNED ? (
				<ActionButton
					action={() => rpc.admin.grantCards.cancelCard({ id: cardId })}
					confirm="Cancel this HCB card grant and return its remaining balance to the organisation?"
					label="Cancel"
					pendingLabel="Cancelling…"
					variant="danger"
				/>
			) : null}
		</>
	)
}
