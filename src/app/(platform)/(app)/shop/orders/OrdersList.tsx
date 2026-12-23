"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Chip, Panel } from "@/components/platform/ui"
import type { ShopOrderStatus } from "@/lib/enums"
import { STAGE_LABELS, STAGE_NEXT } from "@/lib/fulfillment"
import { plural } from "@/lib/numbers"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import type { ShopOrderPublic } from "@/lib/shop"
import { canCancelOrder, cancelBlockedReason } from "@/lib/shop-order"

const STATUS: { [_ in ShopOrderStatus]: { label: string; tone: "sky" | "gold" | "teal" | "coral" | "muted" } } = {
	CANCELLED: { label: "Cancelled", tone: "muted" },
	FULFILLED: { label: "Fulfilled", tone: "teal" },
	ON_HOLD: { label: "On hold", tone: "gold" },
	PENDING: { label: "Pending", tone: "sky" },
	REJECTED: { label: "Rejected", tone: "coral" },
}

const when = (date: Date | null): string | null =>
	date ? date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null

/**
 * A participant's order history, with the changes they can make from it while an order is still open: switching how it is delivered, and cancelling one staff have not acted on.
 *
 * Everything that changes an order is the server's decision, so a change ends in a refresh rather than a local patch: the status, the refunded coins and the shelf's "Ordered" state all come back from the same read. The refresh happens on a refusal too, so a toggle staff have since overtaken disappears instead of staying clickable against a refusal nobody sees.
 * Feedback is kept on the order it belongs to, beside the buttons that caused it, rather than at the top of the list where a long history hides it.
 */
export function OrdersList({ orders }: { orders: ShopOrderPublic[] }) {
	const router = useRouter()
	const [busy, setBusy] = useState<{ delivery: "SHIP" | "GRANT_CARD" | null; id: string } | null>(null)
	const [confirming, setConfirming] = useState<string | null>(null)
	const [feedback, setFeedback] = useState<{ id: string; kind: "error" | "notice"; text: string } | null>(null)

	async function changeDelivery(order: ShopOrderPublic, deliveryPreference: "SHIP" | "GRANT_CARD") {
		if (busy) return

		setBusy({ delivery: deliveryPreference, id: order.id })
		setFeedback(null)
		try {
			await rpc.shop.changeDelivery({ deliveryPreference, id: order.id })
			setFeedback({
				id: order.id,
				kind: "notice",
				text:
					deliveryPreference === "SHIP"
						? `Order #${order.orderNumber} will ship to your address.`
						: `Order #${order.orderNumber} will be paid as a grant card for its value.`,
			})
		} catch (err) {
			setFeedback({
				id: order.id,
				kind: "error",
				text: rpcErrorCode(err)
					? rpcErrorMessage(err, "That delivery could not be changed")
					: "Could not reach the server. Your order is unchanged. Try again.",
			})
		} finally {
			setBusy(null)
			router.refresh()
		}
	}

	async function cancel(order: ShopOrderPublic) {
		if (busy) return

		setBusy({ delivery: null, id: order.id })
		setFeedback(null)
		try {
			await rpc.shop.cancelOrder({ id: order.id })
			setConfirming(null)
			setFeedback({
				id: order.id,
				kind: "notice",
				text: `Order #${order.orderNumber} cancelled. ${order.totalCredits} coins are back in your balance.`,
			})
		} catch (err) {
			setFeedback({
				id: order.id,
				kind: "error",
				text: rpcErrorCode(err)
					? rpcErrorMessage(err, "That order could not be cancelled")
					: "Could not reach the server. Your order is unchanged. Try again.",
			})
		} finally {
			setBusy(null)
			router.refresh()
		}
	}

	if (orders.length === 0)
		return (
			<Panel className="bg-paper px-6 py-14 text-center" radius={20} tone="line">
				<p className="text-[1.05rem] font-extrabold text-navy">No orders yet</p>
				<p className="hand mx-auto mt-2 max-w-[44ch] text-[0.9rem] leading-relaxed text-navy-soft">
					coins you spend in the shop show up here, with how far each order has got.
				</p>
			</Panel>
		)

	return (
		<div className="grid gap-3">
			<ul className="grid gap-3">
				{orders.map(order => {
					const status = STATUS[order.status]
					const cancelable = canCancelOrder(order)
					const placed = when(order.placedAt)
					const cancelled = when(order.cancelledAt)
					const rejected = when(order.rejectedAt)
					const fulfilled = when(order.fulfilledAt)
					const stage = order.fulfillmentStage
					return (
						<li id={`order-${order.id}`} key={order.id}>
							<Panel className="bg-paper p-4 sm:p-5" radius={18} tone="line">
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div className="min-w-0">
										<p className="label text-navy-faint">Order #{order.orderNumber}</p>
										<h2 className="mt-0.5 text-[1.05rem] leading-tight font-extrabold text-navy">
											{order.itemNameSnapshot}
											{order.quantity > 1 && <span className="text-navy-soft"> ×{order.quantity}</span>}
										</h2>
										<p className="hand mt-1 text-[0.82rem] text-navy-soft">
											placed {placed} · {plural(order.totalCredits, "coin")}
										</p>
									</div>
									<Chip tone={status.tone}>{status.label}</Chip>
								</div>

								<div className="mt-3 grid gap-1.5 text-[0.85rem] leading-snug text-navy-soft">
									{order.deliveryPreference === "GRANT_CARD" ? (
										<p>
											You asked for a grant card instead of shipping.
											{order.grantCardStatus === "CANCELED" && " That card was cancelled."}
											{order.grantCardStatus === "RETURNED" && " You returned that card."}
											{order.grantCardStatus === "ISSUED" && order.grantCardIssuedAt && (
												<>
													{" "}
													Issued {when(order.grantCardIssuedAt)} –{" "}
													{order.grantCardUrl ? (
														<a
															className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
															href={order.grantCardUrl}
															rel="noopener noreferrer"
															target="_blank"
														>
															view your card in HCB
														</a>
													) : (
														"check your email from HCB for the card."
													)}
												</>
											)}
										</p>
									) : order.deliveryPreference === "SHIP" ? (
										<p>You asked for this to be shipped to your Hack Club address.</p>
									) : null}
									{order.status === "ON_HOLD" && order.holdReason ? <p>On hold: “{order.holdReason}”</p> : null}
									{order.status === "PENDING" || order.status === "ON_HOLD" ? (
										<p>
											{stage === "UNFULFILLED"
												? "Not ordered from the shop yet."
												: `Fulfilment: ${STAGE_LABELS[stage].toLowerCase()}. ${STAGE_NEXT[stage]}`}
										</p>
									) : null}
									{order.status === "FULFILLED" ? (
										<p>
											Fulfilled{fulfilled ? ` on ${fulfilled}` : ""}.
											{order.trackingNumber
												? ` Tracking ${order.trackingNumber}${order.trackingCarrier ? ` (${order.trackingCarrier})` : ""}.`
												: ""}
										</p>
									) : null}
									{order.status === "CANCELLED" ? (
										<p>
											Cancelled{cancelled ? ` on ${cancelled}` : ""}. The coins are back in your balance.
											{order.cancellationReason ? ` “${order.cancellationReason}”` : ""}
										</p>
									) : null}
									{order.status === "REJECTED" ? (
										<p>
											Rejected{rejected ? ` on ${rejected}` : ""} and refunded.
											{order.rejectionReason ? ` “${order.rejectionReason}”` : ""}
										</p>
									) : null}
									{cancelable ? (
										<p>You can cancel this until staff order it. Your coins are refunded in full.</p>
									) : order.status === "PENDING" || order.status === "ON_HOLD" ? (
										<p>{cancelBlockedReason(order)}</p>
									) : null}
								</div>

								{cancelable && (
									<div className="mt-3 flex flex-wrap items-center gap-2">
										<span className="hand mr-auto text-[0.82rem] text-navy-soft">Delivery</span>
										<Button
											disabled={busy !== null}
											onClick={() => void changeDelivery(order, "SHIP")}
											size="sm"
											variant={order.deliveryPreference === "SHIP" ? "solid" : "outline"}
										>
											{busy?.id === order.id && busy.delivery === "SHIP" ? "Saving…" : "Ship it"}
										</Button>
										<Button
											disabled={busy !== null}
											onClick={() => void changeDelivery(order, "GRANT_CARD")}
											size="sm"
											variant={order.deliveryPreference === "GRANT_CARD" ? "solid" : "outline"}
										>
											{busy?.id === order.id && busy.delivery === "GRANT_CARD" ? "Saving…" : "Grant card"}
										</Button>
									</div>
								)}

								{cancelable && (
									<div className="mt-3 flex flex-wrap items-center justify-end gap-2">
										{confirming === order.id ? (
											<>
												<p className="hand mr-auto text-[0.82rem] leading-snug text-navy-soft">
													Cancel order #{order.orderNumber} and get {order.totalCredits} coins back?
												</p>
												<Button disabled={busy !== null} onClick={() => setConfirming(null)} size="sm" variant="ghost">
													Keep it
												</Button>
												<Button disabled={busy !== null} onClick={() => void cancel(order)} size="sm" variant="coral">
													{busy?.id === order.id && busy.delivery === null ? "Cancelling…" : "Cancel and refund"}
												</Button>
											</>
										) : (
											<Button
												disabled={busy !== null}
												onClick={() => setConfirming(order.id)}
												size="sm"
												variant="outline"
											>
												Cancel order
											</Button>
										)}
									</div>
								)}

								{feedback?.id === order.id && (
									<p
										className={`mt-3 rounded-xl border-2 px-4 py-3 text-[0.9rem] font-semibold ${
											feedback.kind === "error"
												? "border-coral bg-cream text-coral-deep"
												: "border-teal-deep/30 bg-mint/40 text-teal-ink"
										}`}
										role={feedback.kind === "error" ? "alert" : undefined}
									>
										{feedback.text}
									</p>
								)}
							</Panel>
						</li>
					)
				})}
			</ul>
		</div>
	)
}
