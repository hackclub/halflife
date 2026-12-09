"use client"

import type { Route } from "next"
import Link from "next/link"
import { Badge, Button, EmptyState, Table } from "@/app/components/ui"
import { formatUtcDateTime } from "@/lib/deadline"
import type { LedgerKind } from "@/lib/enums"
import { ledgerKindLabel, ledgerKindTone } from "@/lib/ledger-filters"
import { rpc } from "@/lib/rpc/client"
import { useInfiniteRows } from "./useInfiniteRows"

/** One ledger line as the API sends it: the timestamp as text, the rest as the server computed it. */
export interface LedgerListRow {
	amount: number
	createdAt: string
	id: string
	kind: LedgerKind
	note: string | null
	user: { id: string; name: string | null }
}

/** Figures that line up when read down a column, right-aligned on the cell itself so the edge follows the column rather than each value. */
const NUMERIC = { fontVariantNumeric: "tabular-nums", textAlign: "right" } as const

/**
 * The ledger's rows, loading the next page as the bottom of the table comes into view. The filters are in `baseUrl`, so a new search remounts this list rather than appending to the old one. A row's kind badge links back to the page with that kind added to `filters`, the same search with one more condition.
 */
export function LedgerList({
	filters,
	initialCursor,
	initialRows,
	limit,
}: Readonly<{ filters: string; initialCursor: string | null; initialRows: LedgerListRow[]; limit: number }>) {
	const filterParams = new URLSearchParams(filters)
	const { cursor, failed, loadMore, loading, rows, sentinel } = useInfiniteRows<LedgerListRow>({
		fetchPage: pageCursor =>
			rpc.admin.listLedger({
				cursor: pageCursor,
				...(filterParams.get("from") ? { from: filterParams.get("from") ?? undefined } : {}),
				...(filterParams.get("kind") ? { kind: filterParams.get("kind") ?? undefined } : {}),
				...(filterParams.get("q") ? { q: filterParams.get("q") ?? undefined } : {}),
				...(filterParams.get("to") ? { to: filterParams.get("to") ?? undefined } : {}),
				limit,
			}),
		initialCursor,
		initialRows,
	})
	const kindHref = (kind: LedgerKind): Route => {
		const params = new URLSearchParams(filters)
		params.set("kind", kind)
		return `/admin/ledger?${params.toString()}`
	}

	if (rows.length === 0) return <EmptyState>No ledger entries match.</EmptyState>

	return (
		<>
			<Table
				head={[
					"When",
					"Participant",
					"Kind",
					"Note",
					<span key="amount" style={NUMERIC}>
						Amount
					</span>,
				]}
			>
				{rows.map(entry => (
					<tr key={entry.id}>
						<td className="hl-mono">{formatUtcDateTime(new Date(entry.createdAt))}</td>
						<td>
							<Link href={`/admin/users/${entry.user.id}`}>{entry.user.name ?? "-"}</Link>
						</td>
						<td>
							<Link href={kindHref(entry.kind)} title={`Show only ${ledgerKindLabel(entry.kind)} entries`}>
								<Badge tone={ledgerKindTone(entry.kind)}>{ledgerKindLabel(entry.kind)}</Badge>
							</Link>
						</td>
						<td>{entry.note ?? <span className="hl-hint">-</span>}</td>
						<td
							className="hl-mono"
							style={{ ...NUMERIC, color: entry.amount > 0 ? "var(--color-success-ink)" : undefined }}
						>
							{entry.amount > 0 ? `+${entry.amount}` : entry.amount}
						</td>
					</tr>
				))}
			</Table>
			<div aria-live="polite" className="hl-directory-footer">
				{failed ? (
					<>
						<span className="hl-hint">Could not load more entries.</span>
						<Button onClick={loadMore} type="button">
							Try again
						</Button>
					</>
				) : null}
				{loading ? <span className="hl-hint">Loading more entries…</span> : null}
				{!loading && !failed && cursor === null ? (
					<span className="hl-hint">All {rows.length} entries are shown.</span>
				) : null}
			</div>
			<div aria-hidden="true" ref={sentinel} />
		</>
	)
}
