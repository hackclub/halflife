"use client"
import { useState } from "react"
import { Callout, Select } from "@/app/components/ui"
import type { ShopFulfillmentMethod, ShopFulfillmentStage } from "@/lib/enums"
import { METHOD_LABELS, STAGE_LABELS } from "@/lib/fulfillment"
import { sendJson, useAction } from "@/lib/use-action"

const isFulfillmentMethod = (value: string): value is ShopFulfillmentMethod => Object.hasOwn(METHOD_LABELS, value)
const isFulfillmentStage = (value: string): value is ShopFulfillmentStage => Object.hasOwn(STAGE_LABELS, value)

/** A change staff made that the server has not yet shown back, kept against the value it was made from so a newer server value wins. */
interface Pending<T> {
	base: T
	value: T
}

/** The two markings on one order, each saved the moment it changes. */
export function OrderFulfillment({
	orderId,
	method,
	stage,
	cancelled,
}: Readonly<{
	orderId: string
	method: ShopFulfillmentMethod | null
	stage: ShopFulfillmentStage
	/** Cancelled by the participant: the stage is fixed. */
	cancelled: boolean
}>) {
	const { busy, error, run } = useAction()
	const [saved, setSaved] = useState(false)
	const [pendingMethod, setPendingMethod] = useState<Pending<ShopFulfillmentMethod | null>>()
	const [pendingStage, setPendingStage] = useState<Pending<ShopFulfillmentStage>>()
	// Show the value staff picked while it saves, so the select does not snap back to the old one.
	const shownMethod = pendingMethod?.base === method ? pendingMethod.value : method
	const shownStage = pendingStage?.base === stage ? pendingStage.value : stage

	function saveMethod(next: ShopFulfillmentMethod | null) {
		setSaved(false)
		setPendingMethod({ base: method, value: next })
		void run(
			"method",
			async () => {
				const result = await sendJson(`/api/admin/shop/orders/${orderId}/fulfillment`, {
					body: { method: next },
					method: "PATCH",
				})
				if (!result.ok) setPendingMethod(undefined)
				return result
			},
			() => setSaved(true),
		)
	}

	function saveStage(next: ShopFulfillmentStage) {
		setSaved(false)
		setPendingStage({ base: stage, value: next })
		void run(
			"stage",
			async () => {
				const result = await sendJson(`/api/admin/shop/orders/${orderId}/fulfillment`, {
					body: { stage: next },
					method: "PATCH",
				})
				if (!result.ok) setPendingStage(undefined)
				return result
			},
			() => setSaved(true),
		)
	}

	return (
		<div className="hl-stack hl-stack--tight" style={{ gap: "0.4rem" }}>
			<Select
				aria-label="Shipping method"
				disabled={busy === "method"}
				onChange={e => saveMethod(isFulfillmentMethod(e.target.value) ? e.target.value : null)}
				value={shownMethod ?? ""}
			>
				<option value="">Method not chosen</option>
				{Object.entries(METHOD_LABELS).map(([value, label]) => (
					<option key={value} value={value}>
						{label}
					</option>
				))}
			</Select>
			<Select
				aria-label="Fulfilment stage"
				disabled={busy === "stage" || cancelled}
				onChange={e => {
					if (isFulfillmentStage(e.target.value)) saveStage(e.target.value)
				}}
				value={shownStage}
			>
				{Object.entries(STAGE_LABELS)
					// Cancelled is a decision with a refund attached, not a shipping stage staff can tick; the participant's own cancel action sets it.
					.filter(([value]) => value !== "CANCELLED" || cancelled)
					.map(([value, label]) => (
						<option key={value} value={value}>
							{label}
						</option>
					))}
			</Select>
			<p aria-live="polite" className="hl-hint">
				{busy ? "Saving…" : saved ? "Saved" : "Saves as you change it."}
			</p>
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</div>
	)
}
