import { OrderFlowChart } from "@/app/components/admin/FulfillmentCharts"
import { AGE_BUCKETS, AgeBar, Legend } from "@/app/components/admin/ReviewCharts"
import { ShareDonut } from "@/app/components/admin/ShareCharts"
import { EmptyState, Panel, Stat, Table } from "@/app/components/ui"
import { DELIVERY_LABELS, STAGE_LABELS } from "@/lib/fulfillment"
import type { FulfillmentOverview } from "@/lib/fulfillment-overview"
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

/** Shares of the open queue by how buyers chose to receive it, each with its own colour. */
const DELIVERY_COLORS = ["var(--color-teal)", "var(--color-magenta)", "var(--color-field-edge)"]
const STAGE_COLORS = ["var(--color-flame)", "var(--color-coin)", "var(--color-accent)", "var(--color-teal)"]

/** Overview: what is waiting on staff, how the queue has moved, and what the open orders are for. */
export function FulfillmentOverviewTab({ overview }: Readonly<{ overview: FulfillmentOverview }>) {
	const open = overview.totals.pending + overview.totals.onHold
	const hasOpen = open > 0

	return (
		<>
			<div className="hl-row">
				<Stat label="Waiting on staff" value={fmtInt(open)} />
				<Stat label="On hold" value={fmtInt(overview.totals.onHold)} />
				<Stat label="Open value" value={formatUsd(overview.openValueUsd)} />
				<Stat label="Fulfilled, all time" value={fmtInt(overview.totals.fulfilled)} />
				<Stat label="Cancelled, all time" value={fmtInt(overview.totals.cancelled)} />
				<Stat label="Median to fulfil, 30 days" value={fmtDuration(overview.medianFulfilMs)} />
			</div>

			<Panel title="Last 28 days">
				<OrderFlowChart days={overview.daily} />
				<p className="hl-hint hl-note">
					Placed, fulfilled and cancelled are counted on the day each happened, in the programme&apos;s timezone.
					Cancelled is the buyer&apos;s own cancellation; a rejected order is not on the sheet at all.
				</p>
			</Panel>

			<div className="grid gap-4 md:grid-cols-2">
				<Panel title="Open orders by age">
					{hasOpen ? (
						<>
							<AgeBar ages={overview.ages} />
							<div className="mt-3">
								<Legend
									items={AGE_BUCKETS.map((bucket, i) => ({
										color: bucket.color,
										label: `${bucket.label}: ${fmtInt(overview.ages[i] ?? 0)}`,
									}))}
								/>
							</div>
						</>
					) : (
						<EmptyState>Nothing is waiting on staff.</EmptyState>
					)}
					<p className="hl-hint hl-note">
						Age is the time since the order was placed. Pending and on hold orders both count as waiting.
					</p>
				</Panel>

				<Panel title="Where open orders are">
					<ShareDonut
						centerLabel="open"
						colors={STAGE_COLORS}
						empty="Nothing is waiting on staff."
						measure="Open orders by fulfilment stage"
						rows={overview.stages.map(s => ({ label: STAGE_LABELS[s.stage], value: s.count }))}
					/>
				</Panel>
			</div>

			<div className="grid gap-4 md:grid-cols-2">
				<Panel title="How buyers chose to receive">
					<ShareDonut
						centerLabel="open"
						colors={DELIVERY_COLORS}
						empty="Nothing is waiting on staff."
						measure="Open orders by delivery choice"
						rows={[
							{ label: DELIVERY_LABELS.SHIP, value: overview.delivery.ship },
							{ label: DELIVERY_LABELS.GRANT_CARD, value: overview.delivery.grantCard },
							{ label: "Not chosen", value: overview.delivery.notChosen },
						]}
					/>
					<p className="hl-hint hl-note">
						Not chosen is an order placed before the choice was asked, which still needs a decision from the buyer.
					</p>
				</Panel>

				<Panel title="Items">
					{overview.items.length === 0 ? (
						<EmptyState>No orders yet.</EmptyState>
					) : (
						<Table head={["Item", "Open", "Fulfilled", "Open value"]}>
							{overview.items.map(item => (
								<tr key={item.name}>
									<td>{item.name}</td>
									<td className="hl-mono">{fmtInt(item.open)}</td>
									<td className="hl-mono">{fmtInt(item.fulfilled)}</td>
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
