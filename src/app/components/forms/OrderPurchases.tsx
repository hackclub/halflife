"use client"

import { useCallback, useEffect, useState } from "react"
import { z } from "zod"
import { Badge, type BadgeTone, Button, Callout, Field, Select, TextInput } from "@/app/components/ui"
import { ShopPurchaseStatus } from "@/lib/enums"
import { sendJson, useAction } from "@/lib/use-action"

const PURCHASE_STATUSES = Object.values(ShopPurchaseStatus)
type PurchaseStatus = (typeof PURCHASE_STATUSES)[number]

const purchaseStatusSchema = z.enum(PURCHASE_STATUSES)

/** What the order's purchase list returns for each vendor order that covers this shop order. */
const purchaseListSchema = z.object({
	purchases: z.array(
		z.object({
			costCents: z.number().int().nullable(),
			currency: z.string().nullable(),
			deliveredAt: z.string().nullable(),
			id: z.string(),
			note: z.string(),
			orderedAt: z.string().nullable(),
			quantity: z.number().int(),
			status: purchaseStatusSchema,
			trackingCarrier: z.string().nullable(),
			trackingNumber: z.string().nullable(),
			vendorName: z.string(),
			vendorOrderRef: z.string(),
			vendorUrl: z.string().nullable(),
		}),
	),
})

const vendorOptionsSchema = z.object({ vendors: z.array(z.object({ id: z.string(), name: z.string() })) })

type PurchaseJson = z.infer<typeof purchaseListSchema>["purchases"][number]
type VendorOption = z.infer<typeof vendorOptionsSchema>["vendors"][number]

const STATUS: { [_ in PurchaseStatus]: { label: string; tone: BadgeTone } } = {
	BACKORDERED: { label: "Backordered", tone: "warning" },
	CANCELLED: { label: "Cancelled", tone: "muted" },
	DELIVERED: { label: "Delivered", tone: "success" },
	PLACED: { label: "Placed", tone: "info" },
	SHIPPED: { label: "Shipped", tone: "info" },
}

/** A date from a date input, or null when it's empty. */
const dayOrNull = (value: string): string | null => (value === "" ? null : value)

/** A stored timestamp as the YYYY-MM-DD a date input takes. */
const dayOf = (timestamp: string | null): string => (timestamp ? timestamp.slice(0, 10) : "")

/**
 * A typed amount as minor units. Blank is no cost. `valid` is false for anything that isn't a plain, non-negative amount, so the caller can refuse it rather than save a guess.
 */
function parseCents(value: string): { cents: number | null; valid: boolean } {
	if (value.trim() === "") return { cents: null, valid: true }
	const amount = Number(value)
	if (!Number.isFinite(amount) || amount < 0) return { cents: null, valid: false }
	return { cents: Math.round(amount * 100), valid: true }
}

/** A select's value, kept only when it is one of the statuses the server knows. */
function statusFrom(value: string, fallback: PurchaseStatus): PurchaseStatus {
	const parsed = purchaseStatusSchema.safeParse(value)
	return parsed.success ? parsed.data : fallback
}

const formatCost = (cents: number | null, currency: string | null): string =>
	cents === null || currency === null ? "No cost recorded" : `${(cents / 100).toFixed(2)} ${currency}`

/** The vendor orders that cover one shop order: each one's status and details, and a way to record another. */
export function OrderPurchases({ orderId }: Readonly<{ orderId: string }>) {
	const [purchases, setPurchases] = useState<PurchaseJson[] | null>(null)
	const [vendors, setVendors] = useState<VendorOption[]>([])
	const [loadError, setLoadError] = useState<string | null>(null)

	const load = useCallback(async () => {
		const [list, options] = await Promise.all([
			readParsed(`/api/admin/shop/orders/${orderId}/purchases`, purchaseListSchema),
			readParsed("/api/admin/shop/vendors/options", vendorOptionsSchema),
		])
		if (!list || !options) {
			setLoadError("Could not load the vendor orders for this order")
			return
		}
		setLoadError(null)
		setPurchases(list.purchases)
		setVendors(options.vendors)
	}, [orderId])

	useEffect(() => {
		// oxlint-disable-next-line react/set-state-in-effect -- load only sets state after its await; the rule does not follow calls into async functions
		void load()
	}, [load])

	return (
		<div className="hl-stack hl-stack--tight" style={{ gap: "0.75rem" }}>
			{loadError ? <Callout tone="danger">{loadError}</Callout> : null}
			{purchases === null && !loadError ? <p className="hl-hint">Loading vendor orders…</p> : null}
			{purchases !== null && purchases.length === 0 ? (
				<p className="hl-hint">No vendor order records this shop order yet.</p>
			) : null}
			{purchases?.map(purchase => (
				<PurchaseEditor key={purchase.id} onSaved={() => void load()} purchase={purchase} />
			))}
			<NewPurchase onCreated={() => void load()} orderId={orderId} vendors={vendors} />
		</div>
	)
}

/** Fetch and check a response's shape. A failed request or a wrong shape reads as no answer. */
async function readParsed<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
	try {
		const res = await fetch(url)
		if (!res.ok) return null
		const parsed = schema.safeParse(await res.json())
		return parsed.success ? parsed.data : null
	} catch {
		return null
	}
}

function PurchaseEditor({ purchase, onSaved }: Readonly<{ purchase: PurchaseJson; onSaved(): void }>) {
	const { busy, error, run } = useAction()
	const [status, setStatus] = useState<PurchaseStatus>(purchase.status)
	const [orderedAt, setOrderedAt] = useState(dayOf(purchase.orderedAt))
	const [deliveredAt, setDeliveredAt] = useState(dayOf(purchase.deliveredAt))
	const [trackingNumber, setTrackingNumber] = useState(purchase.trackingNumber ?? "")
	const [trackingCarrier, setTrackingCarrier] = useState(purchase.trackingCarrier ?? "")
	const [cost, setCost] = useState(purchase.costCents === null ? "" : (purchase.costCents / 100).toFixed(2))
	const [currency, setCurrency] = useState(purchase.currency ?? "")
	const [note, setNote] = useState(purchase.note)
	const [localError, setLocalError] = useState<string | null>(null)

	const save = async () => {
		const amount = parseCents(cost)
		if (!amount.valid) {
			setLocalError("The cost must be a plain amount, such as 12.99")
			return
		}
		setLocalError(null)
		await run("save", () =>
			sendJson(`/api/admin/shop/purchases/${purchase.id}`, {
				body: {
					costCents: amount.cents,
					currency: amount.cents === null ? null : dayOrNull(currency.toUpperCase()),
					deliveredAt: dayOrNull(deliveredAt),
					note,
					orderedAt: dayOrNull(orderedAt),
					status,
					trackingCarrier,
					trackingNumber,
				},
				method: "PATCH",
			}),
		)
		onSaved()
	}

	const badge = STATUS[status]
	return (
		<section className="hl-stack hl-stack--tight" style={{ gap: "0.5rem" }}>
			<div className="hl-row" style={{ alignItems: "center", gap: "0.5rem" }}>
				<Badge tone={badge.tone}>{badge.label}</Badge>
				<strong>{purchase.vendorName}</strong>
				{purchase.vendorUrl ? (
					<a href={purchase.vendorUrl} rel="noopener noreferrer" target="_blank">
						{purchase.vendorOrderRef || "Vendor order"}
					</a>
				) : (
					<span>{purchase.vendorOrderRef || "No vendor reference"}</span>
				)}
				<span className="hl-hint">
					Covers {purchase.quantity} × this item · {formatCost(purchase.costCents, purchase.currency)}
				</span>
			</div>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{localError ? <Callout tone="danger">{localError}</Callout> : null}
			<div className="hl-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
				<Field label="Status">
					<Select onChange={event => setStatus(statusFrom(event.target.value, status))} value={status}>
						{PURCHASE_STATUSES.map(value => (
							<option key={value} value={value}>
								{STATUS[value].label}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Ordered on">
					<TextInput onChange={event => setOrderedAt(event.target.value)} type="date" value={orderedAt} />
				</Field>
				<Field label="Delivered on">
					<TextInput onChange={event => setDeliveredAt(event.target.value)} type="date" value={deliveredAt} />
				</Field>
				<Field label="Cost">
					<TextInput inputMode="decimal" onChange={event => setCost(event.target.value)} value={cost} />
				</Field>
				<Field label="Currency">
					<TextInput maxLength={3} onChange={event => setCurrency(event.target.value)} value={currency} />
				</Field>
				<Field label="Carrier">
					<TextInput onChange={event => setTrackingCarrier(event.target.value)} value={trackingCarrier} />
				</Field>
				<Field label="Tracking number">
					<TextInput onChange={event => setTrackingNumber(event.target.value)} value={trackingNumber} />
				</Field>
			</div>
			<Field label="Note">
				<TextInput onChange={event => setNote(event.target.value)} value={note} />
			</Field>
			<div>
				<Button disabled={busy !== null} onClick={() => void save()} type="button">
					{busy ? "Saving…" : "Save vendor order"}
				</Button>
			</div>
		</section>
	)
}

function NewPurchase({
	orderId,
	vendors,
	onCreated,
}: Readonly<{ orderId: string; vendors: VendorOption[]; onCreated(): void }>) {
	const { busy, error, run } = useAction()
	const [vendorId, setVendorId] = useState("")
	const [vendorOrderRef, setVendorOrderRef] = useState("")
	const [vendorUrl, setVendorUrl] = useState("")
	const [status, setStatus] = useState<PurchaseStatus>(ShopPurchaseStatus.PLACED)
	const [orderedAt, setOrderedAt] = useState("")
	const [cost, setCost] = useState("")
	const [currency, setCurrency] = useState("USD")
	const [localError, setLocalError] = useState<string | null>(null)

	const create = async () => {
		const amount = parseCents(cost)
		if (!amount.valid) {
			setLocalError("The cost must be a plain amount, such as 12.99")
			return
		}
		if (vendorId === "") {
			setLocalError("Choose the vendor this was bought from")
			return
		}
		setLocalError(null)
		await run("create", () =>
			sendJson("/api/admin/shop/purchases", {
				body: {
					costCents: amount.cents,
					currency: amount.cents === null ? null : currency.toUpperCase(),
					deliveredAt: null,
					lines: [{ quantity: 1, shopOrderId: orderId }],
					note: "",
					orderedAt: dayOrNull(orderedAt),
					status,
					trackingCarrier: "",
					trackingNumber: "",
					vendorId,
					vendorOrderRef,
					vendorUrl: vendorUrl === "" ? null : vendorUrl,
				},
			}),
		)
		setVendorOrderRef("")
		setVendorUrl("")
		setOrderedAt("")
		setCost("")
		onCreated()
	}

	return (
		<section className="hl-stack hl-stack--tight" style={{ gap: "0.5rem" }}>
			<h4>Record a vendor order</h4>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{localError ? <Callout tone="danger">{localError}</Callout> : null}
			<div className="hl-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
				<Field label="Vendor">
					<Select onChange={event => setVendorId(event.target.value)} value={vendorId}>
						<option value="">Choose a vendor</option>
						{vendors.map(vendor => (
							<option key={vendor.id} value={vendor.id}>
								{vendor.name}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Vendor reference">
					<TextInput onChange={event => setVendorOrderRef(event.target.value)} value={vendorOrderRef} />
				</Field>
				<Field label="Link">
					<TextInput onChange={event => setVendorUrl(event.target.value)} placeholder="https://" value={vendorUrl} />
				</Field>
				<Field label="Status">
					<Select onChange={event => setStatus(statusFrom(event.target.value, status))} value={status}>
						{PURCHASE_STATUSES.map(value => (
							<option key={value} value={value}>
								{STATUS[value].label}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Ordered on">
					<TextInput onChange={event => setOrderedAt(event.target.value)} type="date" value={orderedAt} />
				</Field>
				<Field label="Cost">
					<TextInput inputMode="decimal" onChange={event => setCost(event.target.value)} value={cost} />
				</Field>
				<Field label="Currency">
					<TextInput maxLength={3} onChange={event => setCurrency(event.target.value)} value={currency} />
				</Field>
			</div>
			<div>
				<Button disabled={busy !== null} onClick={() => void create()} type="button">
					{busy ? "Recording…" : "Record vendor order"}
				</Button>
			</div>
		</section>
	)
}
