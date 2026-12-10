"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { z } from "zod"
import { Button, Callout, Panel, Table } from "@/app/components/ui"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { formatUsd } from "@/lib/money"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { SHOP_TOP_UP_RUN_CAP } from "@/lib/shop-grant-card-topup-limits"

const itemSchema = z.object({
	amountCents: z.number(),
	cardEmail: z.string(),
	cardId: z.string(),
	grantedCents: z.number(),
	orderId: z.string(),
	targetCents: z.number(),
})

const lockUpdateSchema = z.object({
	cardId: z.string(),
	fromLock: z.array(z.string()),
	grantHashid: z.string(),
	orderId: z.string(),
	toLock: z.array(z.string()),
})

const skipSchema = z.object({ cardId: z.string(), orderId: z.string(), reason: z.string() })

const stuckSchema = z.object({
	amountCents: z.number(),
	cardId: z.string(),
	createdAt: z.string(),
	fromCents: z.number(),
	grantHashid: z.string(),
	hcbGrantedCents: z.number().nullable(),
	id: z.string(),
})

const runSchema = z.object({
	deferred: z.number(),
	dryRun: z.boolean(),
	lockOutcomes: z.array(
		z.object({ applied: z.boolean(), cardId: z.string(), error: z.string().nullable(), orderId: z.string() }),
	),
	outcomes: z.array(
		z.object({
			amountCents: z.number(),
			cardId: z.string(),
			error: z.string().nullable(),
			orderId: z.string(),
			sent: z.boolean(),
			transactionId: z.string().nullable(),
		}),
	),
	plan: z.object({
		balanceCents: z.number(),
		items: z.array(itemSchema),
		lockUpdates: z.array(lockUpdateSchema),
		skipped: z.array(skipSchema),
		stuck: z.array(stuckSchema),
		totalCents: z.number(),
	}),
})

type RunResult = z.infer<typeof runSchema>
type StuckAttempt = z.infer<typeof stuckSchema>

const cardWord = (n: number) => (n === 1 ? "card" : "cards")

/** The order as a link to its row on the Orders tab, filtered to that order. */
function OrderLink({ orderId }: Readonly<{ orderId: string }>) {
	return <Link href={`/admin/fulfillment?order=${orderId}`}>{orderId}</Link>
}

/**
 * Top prize cards up to the coins their orders spent, and bring their merchant locks into line with their items.
 *
 * The preview is the same plan a live run makes, read without writing anything. A live run is only offered once a preview has loaded, and its confirmation states the count and the total, so nothing moves on a single click.
 */
export function TopUpPanel() {
	const router = useRouter()
	const [preview, setPreview] = useState<RunResult | null>(null)
	const [result, setResult] = useState<RunResult | null>(null)
	const [busy, setBusy] = useState<"preview" | "send" | null>(null)
	const [error, setError] = useState<string | null>(null)
	const { confirm, dialog } = useConfirm()

	async function run(dryRun: boolean): Promise<void> {
		setBusy(dryRun ? "preview" : "send")
		setError(null)
		const answer = await rpcResult(() => rpc.admin.shop.runGrantCardTopUps({ dryRun }))
		setBusy(null)
		if (!answer.ok) {
			setError(answer.message)
			return
		}
		const parsed = runSchema.safeParse(answer.data)
		if (!parsed.success) {
			setError("The server's answer was not in the expected shape")
			return
		}
		if (dryRun) {
			setPreview(parsed.data)
			setResult(null)
			return
		}
		setResult(parsed.data)
		setPreview(null)
		router.refresh()
	}

	/** Record whether an attempt with no outcome landed. The preview is read again afterwards, so the card's state is current. */
	async function settle(attempt: StuckAttempt, landed: boolean): Promise<void> {
		const answer = await confirm({
			confirmLabel: landed ? "It landed" : "It did not land",
			message: landed
				? `Confirm only if HCB shows the ${formatUsd(attempt.amountCents / 100)} top-up on this grant. Top-ups are planned from what HCB grants, so a card HCB does not show as topped up is topped up again on the next run.`
				: `Confirm that the ${formatUsd(attempt.amountCents / 100)} top-up on this card did not land on HCB. The card is then topped up again on the next run.`,
			title: "Settle a top-up",
			tone: landed ? "default" : "danger",
		})
		if (answer === null) return
		setBusy("send")
		setError(null)
		const sent = await rpcResult(() => rpc.admin.shop.settleTopUp({ id: attempt.id, landed }))
		setBusy(null)
		if (!sent.ok) {
			setError(sent.message)
			return
		}
		await run(true)
	}

	async function sendNow(): Promise<void> {
		if (!preview) return
		const cards = Math.min(preview.plan.items.length, SHOP_TOP_UP_RUN_CAP)
		const cents = preview.plan.items.slice(0, SHOP_TOP_UP_RUN_CAP).reduce((sum, item) => sum + item.amountCents, 0)
		const answer = await confirm({
			confirmLabel: `Top up ${cards} ${cardWord(cards)}`,
			message: `Top up ${cards} ${cardWord(cards)} by ${formatUsd(cents / 100)} in total, from the HCB balance of ${formatUsd(
				preview.plan.balanceCents / 100,
			)}. Cards whose merchant lock differs from their item are updated first. Nothing is taken back from a card.`,
			title: "Top up prize cards",
		})
		if (answer === null) return
		await run(false)
	}

	const plan = preview?.plan
	const nothingToDo = plan !== undefined && plan.items.length === 0 && plan.lockUpdates.length === 0
	const sendCount = Math.min(plan?.items.length ?? 0, SHOP_TOP_UP_RUN_CAP)
	const sendCents = (plan?.items ?? []).slice(0, SHOP_TOP_UP_RUN_CAP).reduce((sum, item) => sum + item.amountCents, 0)
	const shortfall = plan !== undefined && sendCents > plan.balanceCents

	return (
		<Panel title="Top up prize cards">
			<p className="hl-hint" style={{ margin: 0 }}>
				Each prize card is topped up by the difference between what HCB holds for it and the coins its order spent, at a
				dollar a coin. A card is never reduced. Cards whose merchant lock differs from their item are updated first.
				Cards left out are listed with the reason.
			</p>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{result ? (
				<Callout tone="info">
					Topped up {result.outcomes.filter(o => o.sent).length} {cardWord(result.outcomes.filter(o => o.sent).length)}
					{result.lockOutcomes.some(o => o.applied)
						? `, and updated ${result.lockOutcomes.filter(o => o.applied).length} merchant ${result.lockOutcomes.filter(o => o.applied).length === 1 ? "lock" : "locks"}`
						: ""}
					. {result.deferred > 0 ? `${result.deferred} more wait for the next run.` : ""}
				</Callout>
			) : null}
			{result?.outcomes.some(o => !o.sent) ? (
				<Callout tone="danger">
					<strong>Not topped up</strong>
					<ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
						{result.outcomes
							.filter(o => !o.sent)
							.map(o => (
								<li key={o.cardId}>
									Order <OrderLink orderId={o.orderId} />: {o.error ?? "HCB did not confirm the top-up"}
								</li>
							))}
					</ul>
				</Callout>
			) : null}
			{result?.lockOutcomes.some(o => !o.applied) ? (
				<Callout tone="warning">
					Merchant locks not updated:{" "}
					{result.lockOutcomes
						.filter(o => !o.applied)
						.map((o, index) => (
							<span key={o.cardId}>
								{index > 0 ? "; " : null}
								<OrderLink orderId={o.orderId} /> ({o.error ?? "HCB did not confirm"})
							</span>
						))}
				</Callout>
			) : null}

			<div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
				<Button disabled={busy !== null} onClick={() => void run(true)} type="button">
					{busy === "preview" ? "Checking…" : "Preview top-ups"}
				</Button>
				<Button
					disabled={busy !== null || !preview || nothingToDo || shortfall}
					onClick={() => void sendNow()}
					type="button"
					variant="primary"
				>
					{busy === "send" ? "Topping up…" : `Top up ${sendCount} ${cardWord(sendCount)}`}
				</Button>
			</div>

			{plan ? (
				<>
					{shortfall ? (
						<Callout tone="danger">
							HCB holds {formatUsd(plan.balanceCents / 100)}, less than the {formatUsd(sendCents / 100)} in this batch.
							Nothing can be sent until the balance covers it.
						</Callout>
					) : null}
					{nothingToDo ? (
						<Callout tone="info">Every prize card already holds the coins its order spent.</Callout>
					) : null}
					<Callout tone="info">
						{plan.items.length} {cardWord(plan.items.length)} to top up, {formatUsd(plan.totalCents / 100)} in total
						{plan.lockUpdates.length > 0
							? `; ${plan.lockUpdates.length} merchant ${plan.lockUpdates.length === 1 ? "lock" : "locks"} to update`
							: ""}
						. HCB holds {formatUsd(plan.balanceCents / 100)}. A run sends at most {SHOP_TOP_UP_RUN_CAP} top-ups.
					</Callout>

					{plan.items.length > 0 ? (
						<Table head={["Card", "Granted", "Coins spent", "Top-up"]}>
							{plan.items.map(item => (
								<tr key={item.cardId}>
									<td>{item.cardEmail}</td>
									<td className="oc-num">{formatUsd(item.grantedCents / 100)}</td>
									<td className="oc-num">{formatUsd(item.targetCents / 100)}</td>
									<td className="oc-num">{formatUsd(item.amountCents / 100)}</td>
								</tr>
							))}
						</Table>
					) : null}

					{plan.lockUpdates.length > 0 ? (
						<Table head={["Order", "Merchants before", "Merchants after"]}>
							{plan.lockUpdates.map(update => (
								<tr key={update.cardId}>
									<td>
										<OrderLink orderId={update.orderId} />
									</td>
									<td className="oc-num">{update.fromLock.length}</td>
									<td className="oc-num">{update.toLock.length}</td>
								</tr>
							))}
						</Table>
					) : null}

					{plan.stuck.length > 0 ? (
						<>
							<Callout tone="warning">
								{plan.stuck.length} {plan.stuck.length === 1 ? "top-up has" : "top-ups have"} no recorded outcome, and{" "}
								{plan.stuck.length === 1 ? "its card is" : "their cards are"} left alone until someone settles{" "}
								{plan.stuck.length === 1 ? "it" : "them"}. Check each grant on HCB first.
							</Callout>
							<Table head={["Card", "Granted before", "HCB grants now", "Top-up", "Started", ""]}>
								{plan.stuck.map(attempt => (
									<tr key={attempt.id}>
										<td>{attempt.cardId}</td>
										<td className="oc-num">{formatUsd(attempt.fromCents / 100)}</td>
										<td className="oc-num">
											{attempt.hcbGrantedCents === null ? "not reported" : formatUsd(attempt.hcbGrantedCents / 100)}
										</td>
										<td className="oc-num">{formatUsd(attempt.amountCents / 100)}</td>
										<td>{attempt.createdAt}</td>
										<td>
											<div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
												<Button disabled={busy !== null} onClick={() => void settle(attempt, true)} type="button">
													It landed
												</Button>
												<Button disabled={busy !== null} onClick={() => void settle(attempt, false)} type="button">
													It did not land
												</Button>
											</div>
										</td>
									</tr>
								))}
							</Table>
						</>
					) : null}

					{plan.skipped.length > 0 ? (
						<Table head={["Order", "Left out because"]}>
							{plan.skipped.map(skip => (
								<tr key={skip.cardId}>
									<td>
										<OrderLink orderId={skip.orderId} />
									</td>
									<td>{skip.reason}</td>
								</tr>
							))}
						</Table>
					) : null}
				</>
			) : null}
			{dialog}
		</Panel>
	)
}
