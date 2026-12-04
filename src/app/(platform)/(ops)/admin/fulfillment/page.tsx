import type { Metadata, Route } from "next"
import Link from "next/link"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { PrinterAwardForm } from "@/app/components/forms/PrinterAwardForm"
import { Badge, EmptyState, Field, FilterBar, PageHeader, Panel, Select, Table, TextInput } from "@/app/components/ui"
import { formatUtcDateTime } from "@/lib/deadline"
import { displayName } from "@/lib/display-name"
import { DELIVERY_LABELS, METHOD_LABELS, STAGE_LABELS } from "@/lib/fulfillment"
import { FULFILLMENT_PAGE_SIZE, fulfillmentFiltersFrom, toFulfillmentJson } from "@/lib/fulfillment-sheet"
import { listLegacyShopPreview } from "@/lib/legacy-shop-dm"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { PRINTER_AWARD_LABELS } from "@/lib/printer-award"
import db from "@/lib/prisma8"
import { listPrinterAwards } from "@/lib/queries/admin-orders"
import { getFulfillmentOverview, listFulfillmentOrders } from "@/lib/queries/fulfillment"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { listShopGrantCardBatch } from "@/lib/shop-grant-card-batch"
import { listShopPurchases, type PurchaseState } from "@/lib/shop-purchase-admin"
import { CardBatch } from "./CardBatch"
import { FulfillmentList } from "./FulfillmentList"
import { LegacyDmPanel } from "./LegacyDmPanel"
import { FulfillmentOverviewTab } from "./OverviewTab"
import { PurchasesPanel } from "./PurchasesPanel"
import { TopUpPanel } from "./TopUpPanel"

export const metadata: Metadata = {
	title: "Fulfillment",
}

export const dynamic = "force-dynamic"

interface Search {
	delivery?: SearchParamValue
	from?: SearchParamValue
	item?: SearchParamValue
	method?: SearchParamValue
	order?: SearchParamValue
	stage?: SearchParamValue
	state?: SearchParamValue
	status?: SearchParamValue
	tab?: SearchParamValue
	to?: SearchParamValue
	vendor?: SearchParamValue
}
interface Props {
	searchParams: Promise<Search>
}

/** Award-state colours, matching the badge tones the console already uses. */
const AWARD_TONES = {
	ADDRESS_LOCKED: "warning",
	DELIVERED: "success",
	PACKING: "warning",
	QUALIFIED: "muted",
	REVOKED: "danger",
	SHIPPED: "success",
} as const

/** The order statuses the sheet lists, in plain words. Pending and fulfilled are separate here even when a grant card leaves both in the same stage. */
const ORDER_STATUS_LABELS: { [_: string]: string } = {
	CANCELLED: "Cancelled by participant",
	FULFILLED: "Fulfilled",
	ON_HOLD: "On hold",
	OPEN: "Open: pending or on hold",
	PENDING: "Pending",
}

/** The tabs in the order the chips and the [ and ] keys step through them. */
const TABS = [
	{ id: "overview", label: "Overview" },
	{ id: "orders", label: "Orders" },
	{ id: "batch", label: "Card batch" },
	{ id: "dms", label: "Legacy DMs" },
	{ id: "printers", label: "Printers" },
	{ id: "purchases", label: "Purchases" },
] as const

type FulfillmentTab = (typeof TABS)[number]["id"]

/** The purchase filter, kept to the three states the tab offers. Anything else is the default, open. */
const purchaseState = (value: SearchParamValue | undefined): PurchaseState =>
	value === "all" || value === "delivered" ? value : "open"

/** The active vendors a purchase can be filtered by. */
const listVendorOptions = () =>
	db.orm.public.ShopVendor.where(vendor => vendor.archivedAt.isNull())
		.orderBy(vendor => vendor.name.asc())
		.select("id", "name")
		.all()

/** Orders keeps the bare address, which the sheet's filtered links rely on. */
const tabHref = (id: FulfillmentTab): Route => (id === "orders" ? "/admin/fulfillment" : `/admin/fulfillment?tab=${id}`)

export default async function AdminFulfillmentPage({ searchParams }: Props) {
	await requirePermissionPage(Permission.FULFILL_ORDERS)
	// Every filter and the tab, taken as the single value the URL named: a repeated parameter arrives as an array, and an array is not a value this page can read.
	const search = firstValues(await searchParams)
	const tab: FulfillmentTab = TABS.find(item => item.id === search.tab)?.id ?? "orders"

	const filters = fulfillmentFiltersFrom(search)
	const [orders, overview, awards, batch, dms, purchases, vendors] = await Promise.all([
		tab === "orders" ? listFulfillmentOrders(filters, { limit: FULFILLMENT_PAGE_SIZE }) : null,
		tab === "overview" ? getFulfillmentOverview() : null,
		tab === "printers" ? listPrinterAwards() : null,
		tab === "batch" ? listShopGrantCardBatch() : null,
		tab === "dms" ? listLegacyShopPreview() : null,
		tab === "purchases"
			? listShopPurchases({ state: purchaseState(search.state), vendorId: search.vendor ?? "" })
			: null,
		tab === "purchases" ? listVendorOptions() : null,
	])

	// The rows below load more through the same filters, so the list's address carries them all.
	const filterParams = new URLSearchParams(
		Object.entries({
			delivery: search.delivery,
			from: search.from,
			item: search.item,
			method: search.method,
			order: search.order,
			stage: search.stage,
			status: search.status,
			to: search.to,
		}).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
	)
	const filterKey = filterParams.toString()
	// The same filters without the item, so the notice can drop it.
	const withoutItem = new URLSearchParams(filterParams)
	withoutItem.delete("item")
	const clearItemQuery = withoutItem.toString()
	const clearItemHref = (clearItemQuery ? `/admin/fulfillment?${clearItemQuery}` : "/admin/fulfillment") as Route
	const listParams = new URLSearchParams(filterParams)
	listParams.set("limit", String(FULFILLMENT_PAGE_SIZE))
	// A row's status links to the sheet filtered to its own status, so the address keeps the other filters and the row's status replaces the page's.
	const linkParams = new URLSearchParams(
		Object.entries({
			delivery: search.delivery,
			from: search.from,
			item: search.item,
			method: search.method,
			status: search.status,
			to: search.to,
		}).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
	)

	return (
		<div className="hl-stack hl-page-wide">
			<PageHeader
				actions={
					<div className="hl-row">
						{TABS.map((item, index) => (
							<Link
								aria-current={item.id === tab || undefined}
								aria-keyshortcuts={`Alt+${index + 1}`}
								className="hl-chip"
								href={tabHref(item.id)}
								key={item.id}
							>
								{item.label}
								<kbd className="hl-hotkey hl-tab-key">{index + 1}</kbd>
							</Link>
						))}
					</div>
				}
				compact
				subtitle="Every order that was not rejected, including cancelled ones."
				title="Fulfillment"
			/>
			<TabKeys current={tabHref(tab)} hrefs={TABS.map(item => tabHref(item.id))} />

			{overview ? <FulfillmentOverviewTab overview={overview} /> : null}

			{orders ? (
				<>
					<Panel>
						{search.item ? (
							<p className="hl-hint">
								Showing one item{orders.items[0] ? `: ${orders.items[0].itemNameSnapshot}` : ""}.{" "}
								<Link href={clearItemHref}>Show every item</Link>
							</p>
						) : null}
						<FilterBar
							footer={
								<span className="hl-hint">
									Dates are UTC. A grant card request means the participant asked for the item&rsquo;s value on an HCB
									card instead of shipping.
								</span>
							}
							resetHref="/admin/fulfillment"
						>
							{search.item ? <input name="item" type="hidden" value={search.item} /> : null}
							<div className="hl-filter-group">
								<Field label="Placed from">
									<TextInput defaultValue={search.from ?? ""} name="from" type="date" />
								</Field>
								<Field label="Placed to">
									<TextInput defaultValue={search.to ?? ""} name="to" type="date" />
								</Field>
							</div>
							<div className="hl-filter-group">
								<Field label="Delivery">
									<Select defaultValue={filters.delivery ?? ""} name="delivery">
										<option value="">Any delivery</option>
										<option value="NONE">Not chosen</option>
										{Object.entries(DELIVERY_LABELS).map(([value, label]) => (
											<option key={value} value={value}>
												{label}
											</option>
										))}
									</Select>
								</Field>
								<Field label="Method">
									<Select defaultValue={filters.method ?? ""} name="method">
										<option value="">Any method</option>
										<option value="NONE">Method not chosen</option>
										{Object.entries(METHOD_LABELS).map(([value, label]) => (
											<option key={value} value={value}>
												{label}
											</option>
										))}
									</Select>
								</Field>
								<Field label="Status">
									<Select defaultValue={filters.status ?? ""} name="status">
										<option value="">Any status</option>
										{Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => (
											<option key={value} value={value}>
												{label}
											</option>
										))}
									</Select>
								</Field>
								<Field label="Stage">
									<Select defaultValue={filters.stage ?? ""} name="stage">
										<option value="">Any stage</option>
										{Object.entries(STAGE_LABELS).map(([value, label]) => (
											<option key={value} value={value}>
												{label}
											</option>
										))}
									</Select>
								</Field>
							</div>
						</FilterBar>
					</Panel>

					<Panel>
						{/* Keyed on the filters, so a new search starts a new list rather than appending to the old one. */}
						<FulfillmentList
							baseUrl={`/api/admin/fulfillment?${listParams}`}
							filters={linkParams.toString()}
							initialCursor={orders.nextCursor}
							initialRows={orders.items.map(toFulfillmentJson)}
							key={filterKey}
						/>
					</Panel>
				</>
			) : null}

			{batch ? (
				<>
					<TopUpPanel />
					<CardBatch blocked={batch.blocked} groups={batch.groups} />
				</>
			) : null}

			{dms ? <LegacyDmPanel preview={dms} /> : null}

			{purchases && vendors ? (
				<PurchasesPanel
					purchases={purchases}
					state={purchaseState(search.state)}
					vendorId={search.vendor ?? ""}
					vendors={vendors}
				/>
			) : null}

			{awards ? (
				<Panel title="Printers earned">
					{awards.length === 0 ? (
						<EmptyState>Nobody has shipped all five projects yet.</EmptyState>
					) : (
						<Table
							className="hl-table--roomy hl-table--pin-last"
							head={["Participant", "Qualified", "Status", "Address", "Tracking", "Update"]}
						>
							{awards.map(award => (
								<tr key={award.id}>
									<td>
										<Link href={`/admin/users/${award.user.id}`}>{displayName(award.user)}</Link>
									</td>
									<td className="hl-mono">{formatUtcDateTime(award.qualifiedAt)}</td>
									<td>
										<Badge tone={AWARD_TONES[award.status]}>{PRINTER_AWARD_LABELS[award.status]}</Badge>
										{award.status === "REVOKED" && award.revokedReason ? (
											<div className="hl-hint">{award.revokedReason}</div>
										) : null}
									</td>
									<td>
										{award.addressOnFile ? "locked on file" : <span className="hl-hint">none</span>}
										{award.addressLockedAt ? (
											<div className="hl-hint">{formatUtcDateTime(award.addressLockedAt)}</div>
										) : null}
									</td>
									<td className="hl-mono">
										{award.trackingNumber ? (
											`${award.trackingCarrier ?? ""} ${award.trackingNumber}`.trim()
										) : (
											<span className="hl-hint">-</span>
										)}
									</td>
									<td>
										<PrinterAwardForm awardId={award.id} status={award.status} />
									</td>
								</tr>
							))}
						</Table>
					)}
					<p className="hl-hint">
						A printer is earned by shipping all five projects; the address is snapshotted from the participant&apos;s
						HCA profile when it is locked, so later edits there cannot move a package already being packed.
					</p>
				</Panel>
			) : null}
		</div>
	)
}
