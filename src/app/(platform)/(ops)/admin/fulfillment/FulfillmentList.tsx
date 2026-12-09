"use client"

import { useInfiniteRows } from "@/app/components/admin/useInfiniteRows"
import { Button, EmptyState, Table } from "@/app/components/ui"
import type { FulfillmentOrderJson } from "@/lib/fulfillment-sheet"
import { rpc } from "@/lib/rpc/client"
import { FulfillmentRow } from "./FulfillmentRow"

/**
 * The orders on the sheet, loading the next page as the bottom of the table comes into view. The filters are in `baseUrl`, so a new search remounts this list rather than appending to the old one.
 */
export function FulfillmentList({
	filters,
	initialCursor,
	initialRows,
	limit,
}: Readonly<{ filters: string; initialCursor: string | null; initialRows: FulfillmentOrderJson[]; limit: number }>) {
	const filterParams = new URLSearchParams(filters)
	const { cursor, failed, loadMore, loading, rows, sentinel } = useInfiniteRows<FulfillmentOrderJson>({
		fetchPage: pageCursor =>
			rpc.admin.listFulfillment({
				cursor: pageCursor,
				limit,
				...(filterParams.get("delivery") ? { delivery: filterParams.get("delivery") ?? undefined } : {}),
				...(filterParams.get("from") ? { from: filterParams.get("from") ?? undefined } : {}),
				...(filterParams.get("item") ? { item: filterParams.get("item") ?? undefined } : {}),
				...(filterParams.get("method") ? { method: filterParams.get("method") ?? undefined } : {}),
				...(filterParams.get("stage") ? { stage: filterParams.get("stage") ?? undefined } : {}),
				...(filterParams.get("status") ? { status: filterParams.get("status") ?? undefined } : {}),
				...(filterParams.get("to") ? { to: filterParams.get("to") ?? undefined } : {}),
			}),
		initialCursor,
		initialRows,
		keyOf: order => order.id,
	})

	if (rows.length === 0) return <EmptyState>No orders match.</EmptyState>

	return (
		<>
			<Table
				className="hl-table--roomy"
				head={["#", "Participant", "Item", "Cost (USD)", "Country", "Placed", "Status", "Manage"]}
			>
				{rows.map(order => (
					<FulfillmentRow filters={filters} key={order.id} order={order} />
				))}
			</Table>
			<div aria-live="polite" className="hl-directory-footer">
				{failed ? (
					<>
						<span className="hl-hint">Could not load more orders.</span>
						<Button onClick={loadMore} type="button">
							Try again
						</Button>
					</>
				) : null}
				{loading ? <span className="hl-hint">Loading more orders…</span> : null}
				{!loading && !failed && cursor === null ? (
					<span className="hl-hint">All {rows.length} orders are shown.</span>
				) : null}
			</div>
			<div aria-hidden="true" ref={sentinel} />
		</>
	)
}
