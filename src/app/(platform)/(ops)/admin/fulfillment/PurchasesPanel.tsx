import type { Route } from "next"
import Link from "next/link"
import { Badge, type BadgeTone, Button, EmptyState, Field, Panel, Select, Table } from "@/app/components/ui"
import type { ShopPurchaseStatus } from "@/lib/enums"
import type { PurchaseState } from "@/lib/shop-purchase-admin"

export interface PurchaseRow {
	costCents: number | null
	covers: { item: string; orderId: string; orderNumber: number; quantity: number }[]
	currency: string | null
	deliveredAt: string | null
	id: string
	orderedAt: string | null
	status: ShopPurchaseStatus
	trackingCarrier: string | null
	trackingNumber: string | null
	vendorId: string
	vendorName: string
	vendorOrderRef: string
	vendorUrl: string | null
}

const STATUS: { [_ in ShopPurchaseStatus]: { label: string; tone: BadgeTone } } = {
	BACKORDERED: { label: "Backordered", tone: "warning" },
	CANCELLED: { label: "Cancelled", tone: "muted" },
	DELIVERED: { label: "Delivered", tone: "success" },
	PLACED: { label: "Placed", tone: "info" },
	SHIPPED: { label: "Shipped", tone: "info" },
}

const STATES: { id: PurchaseState; label: string }[] = [
	{ id: "open", label: "Open" },
	{ id: "delivered", label: "Delivered" },
	{ id: "all", label: "All" },
]

const day = (timestamp: string | null): string => (timestamp ? timestamp.slice(0, 10) : "—")

const money = (cents: number | null, currency: string | null): string =>
	cents === null || currency === null ? "—" : `${(cents / 100).toFixed(2)} ${currency}`

/**
 * Every vendor purchase, with the orders it covers. The filters are a plain GET form, so the link and the filter stay the same address: a bookmarked "open, from DigiKey" comes back the same way.
 */
export function PurchasesPanel({
	purchases,
	state,
	vendorId,
	vendors,
}: Readonly<{
	purchases: PurchaseRow[]
	state: PurchaseState
	vendorId: string
	vendors: { id: string; name: string }[]
}>) {
	return (
		<Panel title="Vendor purchases">
			<form className="hl-row" method="get" style={{ alignItems: "flex-end", flexWrap: "wrap", gap: "0.5rem" }}>
				<input name="tab" type="hidden" value="purchases" />
				<Field label="Vendor">
					<Select defaultValue={vendorId} name="vendor">
						<option value="">All vendors</option>
						{vendors.map(vendor => (
							<option key={vendor.id} value={vendor.id}>
								{vendor.name}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Show">
					<Select defaultValue={state} name="state">
						{STATES.map(item => (
							<option key={item.id} value={item.id}>
								{item.label}
							</option>
						))}
					</Select>
				</Field>
				<Button type="submit">Filter</Button>
			</form>

			{purchases.length === 0 ? (
				<EmptyState>No vendor purchases match these filters.</EmptyState>
			) : (
				<Table head={["Vendor", "Reference", "Covers", "Status", "Ordered", "Delivered", "Cost", "Tracking"]}>
					{purchases.map(purchase => {
						const status = STATUS[purchase.status]
						return (
							<tr key={purchase.id}>
								<td>{purchase.vendorName}</td>
								<td>
									{purchase.vendorUrl ? (
										<a href={purchase.vendorUrl} rel="noopener noreferrer" target="_blank">
											{purchase.vendorOrderRef || "Vendor order"}
										</a>
									) : (
										purchase.vendorOrderRef || <span className="hl-hint">—</span>
									)}
								</td>
								<td>
									{purchase.covers.map(cover => (
										<div key={`${purchase.id}-${cover.orderId}`}>
											<Link href={`/admin/fulfillment?order=${cover.orderId}` as Route}>
												#{cover.orderNumber} {cover.item}
											</Link>
											{cover.quantity > 1 ? ` × ${cover.quantity}` : null}
										</div>
									))}
								</td>
								<td>
									<Badge tone={status.tone}>{status.label}</Badge>
								</td>
								<td className="hl-mono">{day(purchase.orderedAt)}</td>
								<td className="hl-mono">{day(purchase.deliveredAt)}</td>
								<td className="hl-num">{money(purchase.costCents, purchase.currency)}</td>
								<td className="hl-mono">
									{purchase.trackingNumber ? (
										`${purchase.trackingCarrier ?? ""} ${purchase.trackingNumber}`.trim()
									) : (
										<span className="hl-hint">—</span>
									)}
								</td>
							</tr>
						)
					})}
				</Table>
			)}
		</Panel>
	)
}
