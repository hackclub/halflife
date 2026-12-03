import type { Route } from "next"
import Link from "next/link"
import { OrderFlowChart } from "@/app/components/admin/FulfillmentCharts"
import { AGE_BUCKETS, AgeBar } from "@/app/components/admin/ReviewCharts"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { EmptyState, Panel, Stat, Table } from "@/app/components/ui"
import { DELIVERY_LABELS, STAGE_LABELS } from "@/lib/fulfillment"
import { type FulfillmentOverview, OVERVIEW_AGE_WINDOWS, TURNAROUND_DAYS } from "@/lib/fulfillment-overview"
import { formatUsd } from "@/lib/money"
import { fmtInt } from "@/lib/numbers"
import { DAY_MS } from "@/lib/time"

const HOUR_MS = 60 * 60 * 1000

/** A wait in the coarsest unit that still reads: minutes, hours, then days. */
const fmtDuration = (ms: number | null): string => {
	if (ms === null) return "—"
	if (ms < HOUR_MS) return `${Math.max(0, Math.round(ms / 60_000))}m`
	if (ms < DAY_MS) return `${(ms / HOUR_MS).toFixed(1)}h`
	return `${(ms / DAY_MS).toFixed(1)}d`
}

/** The fulfilment sheet with these filters and no others, so every figure can link to the orders it counts. */
const sheetHref = (filters: { [_: string]: string | undefined }): Route => {
	const query = new URLSearchParams(
		Object.entries(filters).filter((entry): entry is [string, string] => entry[1] !== undefined),
	).toString()
	return (query ? `/admin/fulfillment?${query}` : "/admin/fulfillment") as Route
}

/** The `YYYY-MM-DD` that is `by` UTC days from `day`. */
const shiftDay = (day: string, by: number): string =>
	new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10)

/** The age buckets' names, in the order of `OVERVIEW_AGE_WINDOWS`. */
const AGE_LABELS = ["Today", "1-2 days", "3-6 days", "7+ days"] as const

const DELIVERY_COLORS = [
	"var(--color-teal)",
	"var(--color-teal-soft)",
	"var(--color-magenta)",
	"var(--color-coin)",
	"var(--color-ink-muted)",
	"var(--color-field-edge)",
]
const STAGE_COLORS = ["var(--color-flame)", "var(--color-coin)", "var(--color-accent)", "var(--color-teal)"]

/** Overview: what is waiting on staff, how the queue has moved, and what the orders are for. Each figure links to the Orders filters that count it. */
export function FulfillmentOverviewTab({ overview }: Readonly<{ overview: FulfillmentOverview }>) {
	const open = overview.totals.pending + overview.totals.onHold
	const hasOpen = open > 0
	// The chart's last day is today, and every link's dates count back from it in UTC, as the Orders filters do.
	const today = overview.daily.at(-1)?.day ?? ""
	const first = overview.daily[0]?.day ?? today
	const { delivery } = overview
	const choices = [
		{ delivery: "SHIP", label: DELIVERY_LABELS.SHIP, split: delivery.ship },
		{ delivery: "GRANT_CARD", label: DELIVERY_LABELS.GRANT_CARD, split: delivery.grantCard },
		{ delivery: "NONE", label: "Not chosen", split: delivery.notChosen },
	]
	const deliveryTotal = choices.reduce((n, c) => n + c.split.fulfilled + c.split.open, 0)

	return (
		<>
			<div className="hl-row">
				<Link className="text-current no-underline" href={sheetHref({ status: "OPEN" })}>
					<Stat label="Waiting on staff" value={fmtInt(open)} />
				</Link>
				<Link className="text-current no-underline" href={sheetHref({ status: "ON_HOLD" })}>
					<Stat label="On hold" value={fmtInt(overview.totals.onHold)} />
				</Link>
				<Link className="text-current no-underline" href={sheetHref({ status: "OPEN" })}>
					<Stat label="Open value" value={formatUsd(overview.openValueUsd)} />
				</Link>
				<Link className="text-current no-underline" href={sheetHref({ status: "FULFILLED" })}>
					<Stat label="Fulfilled, all time" value={fmtInt(overview.totals.fulfilled)} />
				</Link>
				<Link className="text-current no-underline" href={sheetHref({ status: "CANCELLED" })}>
					<Stat label="Cancelled, all time" value={fmtInt(overview.totals.cancelled)} />
				</Link>
				<Link
					className="text-current no-underline"
					href={sheetHref({ from: shiftDay(today, -(TURNAROUND_DAYS - 1)), status: "FULFILLED" })}
				>
					<Stat label="Median to fulfil, 30 days" value={fmtDuration(overview.medianFulfilMs)} />
				</Link>
			</div>

			<Panel
				actions={
					<Link className="hl-hint" href={sheetHref({ from: first, to: today })}>
						Orders placed in these 28 days
					</Link>
				}
				title="Last 28 days"
			>
				<OrderFlowChart days={overview.daily} />
				<p className="hl-hint hl-note">
					Placed, fulfilled and cancelled are counted on the day each happened, in UTC, the days the Orders filters use.
					Cancelled is the buyer&apos;s own cancellation; a rejected order is not on the sheet at all.
				</p>
			</Panel>

			<div className="grid gap-4 md:grid-cols-2">
				<Panel
					actions={
						<Link className="hl-hint" href={sheetHref({ status: "OPEN" })}>
							Open orders
						</Link>
					}
					title="Open orders by age"
				>
					{hasOpen ? (
						<>
							<AgeBar ages={overview.ages} />
							<ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 p-0 text-[0.78rem] text-(--color-ink-muted)">
								{OVERVIEW_AGE_WINDOWS.map((window, i) => (
									<li className="list-none" key={AGE_LABELS[i]}>
										<Link
											className="inline-flex items-center gap-[0.4rem] hover:underline"
											href={sheetHref({
												from: window.to === null ? undefined : shiftDay(today, -window.to),
												status: "OPEN",
												to: shiftDay(today, -window.from),
											})}
										>
											<span
												aria-hidden="true"
												className="inline-block size-[0.7rem] rounded-[2px]"
												style={{ background: AGE_BUCKETS[i]?.color }}
											/>
											{AGE_LABELS[i]}: {fmtInt(overview.ages[i] ?? 0)}
										</Link>
									</li>
								))}
							</ul>
						</>
					) : (
						<EmptyState>Nothing is waiting on staff.</EmptyState>
					)}
					<p className="hl-hint hl-note">
						Age is the UTC day the order was placed on, counted back from today. Pending and on hold orders both count
						as waiting.
					</p>
				</Panel>

				<Panel
					actions={
						<Link className="hl-hint" href={sheetHref({ status: "OPEN" })}>
							Open orders
						</Link>
					}
					title="Where open orders are"
				>
					<ShareDonut
						centerLabel="open"
						colors={STAGE_COLORS}
						empty="Nothing is waiting on staff."
						measure="Open orders by fulfilment stage"
						rows={overview.stages.map(s => ({
							href: sheetHref({ stage: s.stage, status: "OPEN" }),
							label: STAGE_LABELS[s.stage],
							value: s.count,
						}))}
					/>
				</Panel>
			</div>

			<div className="grid gap-4 md:grid-cols-2">
				<Panel
					actions={
						<Link className="hl-hint" href={sheetHref({})}>
							All orders
						</Link>
					}
					title="How buyers chose to receive"
				>
					<ShareDonut
						centerLabel="orders"
						colors={DELIVERY_COLORS}
						empty="No orders yet."
						measure="Orders by delivery choice and fulfilment"
						rows={choices.flatMap(choice => [
							{
								href: sheetHref({ delivery: choice.delivery, status: "FULFILLED" }),
								label: `${choice.label}, fulfilled`,
								value: choice.split.fulfilled,
							},
							{
								href: sheetHref({ delivery: choice.delivery, status: "OPEN" }),
								label: `${choice.label}, unfulfilled`,
								value: choice.split.open,
							},
						])}
					/>
					<p className="hl-hint hl-note">
						{fmtInt(deliveryTotal)} orders, fulfilled or not. Unfulfilled is pending or on hold; cancelled orders are
						not counted here. Not chosen is an order placed before the choice was asked.
					</p>
				</Panel>

				<Panel
					actions={
						<Link className="hl-hint" href={sheetHref({})}>
							All orders
						</Link>
					}
					title="Items"
				>
					{overview.items.length === 0 ? (
						<EmptyState>No orders yet.</EmptyState>
					) : (
						<Table head={["Item", "Open", "Fulfilled", "Open value"]}>
							{overview.items.map(item => (
								<tr key={item.id}>
									<td>
										<Link className="hover:underline" href={sheetHref({ item: item.id })}>
											{item.name}
										</Link>
									</td>
									<td className="hl-mono">
										<Link className="hover:underline" href={sheetHref({ item: item.id, status: "OPEN" })}>
											{fmtInt(item.open)}
										</Link>
									</td>
									<td className="hl-mono">
										<Link className="hover:underline" href={sheetHref({ item: item.id, status: "FULFILLED" })}>
											{fmtInt(item.fulfilled)}
										</Link>
									</td>
									<td className="hl-mono">{formatUsd(item.openValueUsd)}</td>
								</tr>
							))}
						</Table>
					)}
				</Panel>
			</div>
		</>
	)
}
