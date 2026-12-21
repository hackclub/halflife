"use client"
import { useState } from "react"
import { Button, Callout, TextInput } from "@/app/components/ui"
import { formatUsd } from "@/lib/money"
import type { PrizeCardTopUpPreview } from "@/lib/prize-card-topup"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

const coinsText = (count: number) => (count === 1 ? "1 coin" : `${count} coins`)

/**
 * Top one issued prize card up by a typed amount, from the fulfilment sheet.
 *
 * Every dollar costs the maker a coin, so the preview says what the top-up takes before anything is sent. The server reads HCB fresh for that preview, and the confirm button only goes live once it has answered.
 */
export function PrizeTopUpForm({ cardId }: Readonly<{ cardId: string }>) {
	const [amount, setAmount] = useState("")
	const [preview, setPreview] = useState<PrizeCardTopUpPreview | null>(null)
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
			() => rpcResult(() => rpc.admin.shop.previewPrizeCardTopUp({ amountCents, cardId })),
			data => setPreview(data),
		)
	}

	function confirmTopUp() {
		if (!preview) return
		void run(
			"topup",
			() => rpcResult(() => rpc.admin.shop.topUpPrizeCard({ amountCents: preview.amountCents, cardId })),
			data => {
				setPreview(null)
				setAmount("")
				setDone(
					`Topped up by ${formatUsd(data.amountCents / 100)}; ${coinsText(data.chargedCoins)} taken from the maker`,
				)
			},
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<form className="hl-row" onSubmit={previewSubmit}>
				<TextInput
					aria-label="Prize top-up amount in dollars"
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
					{busy === "preview" ? "Checking…" : "Top up prize"}
				</Button>
			</form>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{done ? <Callout tone="info">{done}</Callout> : null}
			{preview ? (
				<div className="hl-hint">
					<p>
						Card holds {formatUsd(preview.grantedCents / 100)}; it would hold{" "}
						{formatUsd(preview.grantedAfterCents / 100)} after this.
					</p>
					<p>
						Topping up {formatUsd(preview.amountCents / 100)} takes {coinsText(preview.chargedCoins)} from the
						maker&rsquo;s balance (they have {preview.spendableCoins}).
					</p>
					<Button disabled={busy !== null} onClick={confirmTopUp} type="button" variant="primary">
						{busy === "topup" ? "Topping up…" : `Top up and take ${coinsText(preview.chargedCoins)}`}
					</Button>
				</div>
			) : null}
		</div>
	)
}
