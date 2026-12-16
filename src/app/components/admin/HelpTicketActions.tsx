"use client"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { BULK_CLOSE_LIMIT, STALE_AFTER_DAYS } from "@/lib/help-ticket-close"
import { rpc } from "@/lib/rpc/client"

/**
 * Closing help tickets nobody is going to answer, client-side so each button can carry its typed RPC call.
 *
 * The thread is told why it closed, and the mirror leaves the queue, so the close is visible to the asker as well as the team.
 */

export function HelpTicketCloseButtons({ helpChannel, helpTs }: { helpChannel: string; helpTs: string }) {
	return (
		<div className="hl-row">
			<ActionButton
				action={() => rpc.admin.closeHelpTicket({ helpChannel, helpTs, reason: "helped" })}
				confirm="Close this ticket as helped? Its thread will say it was helped by the Half Life team, and it leaves the queue. No helper is credited, since staff closes do not record who answered."
				label="Helped"
			/>
			<ActionButton
				action={() => rpc.admin.closeHelpTicket({ helpChannel, helpTs, reason: "superseded" })}
				confirm="Close this ticket as superseded? Its thread will say the answer has moved on, and it leaves the queue."
				label="Superseded"
			/>
			<ActionButton
				action={() => rpc.admin.closeHelpTicket({ helpChannel, helpTs, reason: "stale" })}
				confirm="Close this ticket as stale? Its thread will say it sat too long, and it leaves the queue."
				label="Stale"
			/>
		</div>
	)
}

export function StaleTicketsButton({ count }: { count: number }) {
	const closing = Math.min(count, BULK_CLOSE_LIMIT)
	return (
		<ActionButton
			action={() => rpc.admin.closeStaleTickets()}
			confirm={`Close the oldest ${closing} of ${count} tickets open more than ${STALE_AFTER_DAYS} days, as stale? Each thread will say so and they leave the queue.`}
			label={`Close oldest ${closing} as stale`}
		/>
	)
}
