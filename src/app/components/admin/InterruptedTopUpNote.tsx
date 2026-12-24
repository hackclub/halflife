"use client"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { formatUsd } from "@/lib/money"
import { plural } from "@/lib/numbers"
import { rpc } from "@/lib/rpc/client"
import type { InterruptedTopUp } from "@/lib/user-grant-cards"

/**
 * A top-up whose request was cut off, on its card's row: what to look for on HCB, and the two answers that free the card.
 */
export function InterruptedTopUpNote({
	canSettle,
	cardId,
	topUp,
}: Readonly<{ canSettle: boolean; cardId: string; topUp: InterruptedTopUp }>) {
	const { amountCents, chargedCoins, fromCents } = topUp
	const amount = formatUsd(amountCents / 100)
	const coins = plural(chargedCoins, "coin")
	return (
		<div className="hl-stack hl-stack--tight">
			<p className="hl-hint">
				A {amount} top-up has no recorded outcome. Check the grant on HCB: it held {formatUsd(fromCents / 100)} before,
				and {formatUsd((fromCents + amountCents) / 100)} if this landed. The card can&rsquo;t be topped up or cancelled
				until then.
			</p>
			{canSettle ? (
				<div className="hl-row">
					<ActionButton
						action={() => rpc.admin.grantCards.settleTopUp({ cardId, landed: true })}
						confirm={`Record that HCB shows this ${amount} top-up?${chargedCoins > 0 ? ` The ${coins} it took stay taken.` : ""}`}
						label="It landed"
						pendingLabel="Saving…"
					/>
					<ActionButton
						action={() => rpc.admin.grantCards.settleTopUp({ cardId, landed: false })}
						confirm={`Record that HCB doesn't show this ${amount} top-up?${chargedCoins > 0 ? ` The maker gets ${coins} back.` : ""}`}
						label="It didn't land"
						pendingLabel="Saving…"
						variant="danger"
					/>
				</div>
			) : null}
		</div>
	)
}
