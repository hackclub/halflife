import { EmptyState, Panel, Table } from "@/app/components/ui"
import type { LedgerEntryRow } from "@/lib/currency"
import { formatUtcDateTime } from "@/lib/deadline"
import type { UserDetailOrder } from "@/lib/queries/admin-users"

export function UserLedgerPanel({ ledger }: { ledger: LedgerEntryRow[] }) {
	return (
		<Panel title="Ledger">
			{ledger.length === 0 ? (
				<EmptyState>No entries.</EmptyState>
			) : (
				<Table head={["When", "Kind", "Note", "Amount", "Balance"]}>
					{ledger.map(entry => (
						<tr key={entry.id}>
							<td className="hl-mono">{formatUtcDateTime(entry.createdAt)}</td>
							<td className="hl-mono">{entry.kind}</td>
							<td>{entry.note ?? "-"}</td>
							<td className="hl-mono">{entry.amount > 0 ? `+${entry.amount}` : entry.amount}</td>
							<td className="hl-mono">{entry.balanceAfter}</td>
						</tr>
					))}
				</Table>
			)}
		</Panel>
	)
}

export function UserOrdersPanel({ orders }: { orders: UserDetailOrder[] }) {
	return (
		<Panel title="Orders">
			{orders.length === 0 ? (
				<EmptyState>No orders.</EmptyState>
			) : (
				<Table head={["#", "Item", "Cost", "Status"]}>
					{orders.map(order => (
						<tr key={order.id}>
							<td className="hl-mono">{order.orderNumber}</td>
							<td>{order.itemNameSnapshot}</td>
							<td>{order.totalCredits}</td>
							<td>{order.status.toLowerCase()}</td>
						</tr>
					))}
				</Table>
			)}
		</Panel>
	)
}
