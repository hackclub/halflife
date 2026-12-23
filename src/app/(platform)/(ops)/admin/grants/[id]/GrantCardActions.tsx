"use client"
import { useState } from "react"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { Button, Callout, TextInput } from "@/app/components/ui"
import { HcbGrantCardStatus } from "@/lib/enums"
import type { GrantCardTopUpPreview } from "@/lib/grant-card-topup"
import { formatUsd } from "@/lib/money"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

/**
 * The per-card actions on the batch page: reconcile an ambiguous attempt against HCB, cancel a live grant, or top one up.
 *
 * A client component because the actions are typed RPC calls (functions cannot cross from the server page), while the buttons themselves keep `ActionButton`'s confirm-and-refresh behaviour.
 * The top-up is the one action that needs a typed amount and a price check before it sends, so it previews first: the server reads HCB fresh and says what the maker's coins pay, and only then does the confirm button go live.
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
			{hasGrant && status === HcbGrantCardStatus.ISSUED ? <TopUpForm cardId={cardId} /> : null}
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

/** Top one issued card up by a typed amount, previewing the coin charge before anything is sent. */
function TopUpForm({ cardId }: { cardId: string }) {
	const [amount, setAmount] = useState("")
	const [preview, setPreview] = useState<GrantCardTopUpPreview | null>(null)
	const [done, setDone] = useState<string | null>(null)
	const { busy, error, refuse, run } = useAction()

	const amountCents = Math.round(Number(amount) * 100)

	function previewSubmit(e: React.SubmitEvent) {
		e.preventDefault()
		setDone(null)
		if (!Number.isFinite(amountCents) || amountCents < 1 || amountCents > 100_000) {
			setPreview(null)
			refuse("Enter an amount between $0.01 and $1,000")
			return
		}
		void run(
			"preview",
			() => rpcResult(() => rpc.admin.grantCards.previewCardTopUp({ amountCents, id: cardId })),
			data => setPreview(data),
		)
	}

	function confirmTopUp() {
		if (!preview) return
		void run(
			"topup",
			() => rpcResult(() => rpc.admin.grantCards.topUpCard({ amountCents: preview.amountCents, id: cardId })),
			data => {
				setPreview(null)
				setAmount("")
				setDone(
					data.chargedCoins > 0
						? `Topped up by ${formatUsd(data.amountCents / 100)}; ${data.chargedCoins} coins taken from the maker`
						: `Topped up by ${formatUsd(data.amountCents / 100)}, free within the tier limit`,
				)
			},
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<form className="hl-row" onSubmit={previewSubmit}>
				<TextInput
					aria-label="Top-up amount in dollars"
					className="w-24"
					min="0.01"
					onChange={e => {
						setAmount(e.target.value)
						setPreview(null)
					}}
					placeholder="$ amount"
					step="0.01"
					type="number"
					value={amount}
				/>
				<Button disabled={busy !== null || !amount} type="submit" variant="primary">
					{busy === "preview" ? "Checking…" : "Top up"}
				</Button>
			</form>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{done ? <Callout tone="info">{done}</Callout> : null}
			{preview ? (
				<div className="hl-hint">
					<p>
						Card holds {formatUsd(preview.grantedCents / 100)}; Tier {preview.tier} limit{" "}
						{formatUsd(preview.limitCents / 100)} (+$3 margin).
						{preview.earlierSpentCents > 0
							? ` Earlier cards for this project spent ${formatUsd(preview.earlierSpentCents / 100)}, which counts towards the limit.`
							: null}
						{preview.paidOutCents > 0
							? ` ${formatUsd(preview.paidOutCents / 100)} was withdrawn from this card to pay for parts, which counts too.`
							: null}
					</p>
					<p>
						{preview.chargedCoins > 0
							? `Topping up ${formatUsd(preview.amountCents / 100)} puts ${formatUsd(preview.excessCents / 100)} past the limit, so ${preview.chargedCoins} coins come out of the maker's balance (they have ${preview.spendableCoins}).`
							: `Topping up ${formatUsd(preview.amountCents / 100)} is free: within the tier limit plus margin.`}
					</p>
					<Button disabled={busy !== null} onClick={confirmTopUp} type="button" variant="primary">
						{busy === "topup"
							? "Topping up…"
							: preview.chargedCoins > 0
								? `Top up and take ${preview.chargedCoins} coins`
								: "Top up free"}
					</Button>
				</div>
			) : null}
		</div>
	)
}
