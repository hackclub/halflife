"use client"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Callout, TextInput } from "@/app/components/ui"
import type { CoinSwapPreview } from "@/lib/grant-card-swap"
import { formatUsd } from "@/lib/money"
import { plural } from "@/lib/numbers"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

/**
 * On a returned card's row: send the money again, taking back the maker's return coins, or, for a card converted to a reimbursement, after staff confirm its report is deleted. It previews first, so the confirm button names the figures.
 */
export function CoinSwapForm({ cardId, converted }: Readonly<{ cardId: string; converted: boolean }>) {
	const [reportDeleted, setReportDeleted] = useState(false)
	const router = useRouter()
	const [amount, setAmount] = useState("")
	const [preview, setPreview] = useState<CoinSwapPreview | null>(null)
	const { busy, error, run } = useAction()

	const amountCents = amount ? Math.round(Number(amount) * 100) : undefined

	function previewSubmit(e: React.SubmitEvent) {
		e.preventDefault()
		void run(
			"preview",
			() =>
				rpcResult(() =>
					converted
						? rpc.admin.grantCards.previewConvertedReissue({ amountCents, id: cardId })
						: rpc.admin.grantCards.previewCoinSwap({ amountCents, id: cardId }),
				),
			data => setPreview(data),
		)
	}

	function confirmSwap() {
		if (!preview) return
		void run(
			"swap",
			() =>
				rpcResult(() => {
					const input = { amountCents: preview.amountCents, id: cardId }
					return converted
						? rpc.admin.grantCards.reissueConvertedCard({ ...input, reportDeleted: true })
						: rpc.admin.grantCards.swapCoinsForGrant(input)
				}),
			() => {
				setPreview(null)
				router.refresh()
			},
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<form className="hl-row" onSubmit={previewSubmit}>
				<TextInput
					aria-label="Amount to reissue in dollars, blank for everything left"
					className="w-24"
					min="1"
					onChange={e => {
						setAmount(e.target.value)
						setPreview(null)
						setReportDeleted(false)
					}}
					placeholder="$ all left"
					step="0.01"
					type="number"
					value={amount}
				/>
				<Button disabled={busy !== null} type="submit">
					{busy === "preview" ? "Checking…" : converted ? "Reissue as grant card" : "Swap coins for grant"}
				</Button>
			</form>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{preview ? (
				<div className="hl-hint">
					<p>
						{formatUsd(preview.spentCents / 100)} spent, {formatUsd(preview.leftCents / 100)} left.{" "}
						{converted
							? `A new ${formatUsd(preview.amountCents / 100)} grant.`
							: `A new ${formatUsd(preview.amountCents / 100)} grant takes ${plural(preview.coinsToTake, "coin")} from the maker (they have ${preview.spendableCoins}).`}
					</p>
					{converted ? (
						<label className="hl-row">
							<input checked={reportDeleted} onChange={e => setReportDeleted(e.target.checked)} type="checkbox" />I
							deleted the reimbursement report on HCB, and it was not paid out
						</label>
					) : null}
					<Button
						disabled={busy !== null || (converted && !reportDeleted)}
						onClick={confirmSwap}
						type="button"
						variant="primary"
					>
						{busy === "swap"
							? "Sending…"
							: converted
								? "Send grant"
								: `Send grant and take ${plural(preview.coinsToTake, "coin")}`}
					</Button>
				</div>
			) : null}
		</div>
	)
}
