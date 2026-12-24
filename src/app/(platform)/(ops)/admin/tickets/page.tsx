import type { Metadata, Route } from "next"
import Link from "next/link"
import { AdminTabs, tabHrefs } from "@/app/components/admin/AdminTabs"
import { HelpTicketCloseButtons, StaleTicketsButton } from "@/app/components/admin/HelpTicketActions"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { Badge, EmptyState, Field, FilterBar, PageHeader, Panel, Select, Table, TextInput } from "@/app/components/ui"
import { formatUtcDateTime } from "@/lib/deadline"
import { closeReasonLabel, STALE_AFTER_DAYS } from "@/lib/help-ticket-close"
import { parseHelpTicketRefs } from "@/lib/help-ticket-ref"
import { utcDay } from "@/lib/ledger-filters"
import { fmtInt } from "@/lib/numbers"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import {
	countHelpTickets,
	countStaleHelpTickets,
	defaultHelpTicketOrder,
	findHelpTickets,
	type HelpTicketOrder,
	type HelpTicketPerson,
	type HelpTicketRow,
	type HelpTicketState,
	listHelpTickets,
} from "@/lib/queries/admin-tickets"
import { requestTime } from "@/lib/request-time"
import { slackThreadUrl } from "@/lib/routes"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { DAY_MS, formatAgoMs } from "@/lib/time"

export const metadata: Metadata = {
	title: "Help tickets",
}

export const dynamic = "force-dynamic"

type Filter = HelpTicketState

const FILTERS: { id: Filter; label: string }[] = [
	{ id: "open", label: "Open" },
	{ id: "closed", label: "Closed" },
	{ id: "all", label: "All" },
]

interface Search {
	cursor?: string
	order?: HelpTicketOrder
	since?: string
}

const filterHref = (filter: Filter, { cursor, order, since }: Search = {}): Route => {
	const params = new URLSearchParams()
	if (filter !== "open") params.set("status", filter)
	if (since) params.set("since", since)
	if (order) params.set("order", order)
	if (cursor) params.set("cursor", cursor)
	const text = params.toString()
	return text ? `/admin/tickets?${text}` : "/admin/tickets"
}

/** Who a Slack ID belongs to: their account when one holds it, the ID itself when none does. */
function PersonCell({ person, slackId }: { person: HelpTicketPerson | null; slackId: string }) {
	if (!person)
		return (
			<>
				<span className="hl-mono">{slackId}</span>
				<div className="hl-hint">no account</div>
			</>
		)
	return (
		<>
			<Link href={`/admin/users/${person.id}`}>{person.name ?? slackId}</Link>
			{person.name ? <div className="hl-hint hl-mono">{slackId}</div> : null}
		</>
	)
}

/**
 * The help tickets from #half-life-help: every question posted there opens one, and the helpers'
 * buttons in Slack close it. Open tickets run longest-waiting first, so the queue reads in the
 * order it should be worked; closed ones run most recently closed first. Either order can be
 * reversed, the lists can start from a date, and particular tickets can be looked up by their
 * thread link. The record here is only
 * who asked, when, and who closed it – the question itself stays in its Slack thread, named by
 * the message timestamp, because that is where a helper answers it.
 */
export default async function AdminHelpTicketsPage({
	searchParams,
}: {
	searchParams: Promise<{
		cursor?: SearchParamValue
		order?: SearchParamValue
		q?: SearchParamValue
		since?: SearchParamValue
		status?: SearchParamValue
	}>
}) {
	await requirePermissionPage(Permission.VIEW_USERS)

	// The filter and the page cursor, each taken as the single value the URL named: a repeated parameter arrives as an array, and an array is not a value this page can read.
	const params = firstValues(await searchParams)
	const q = params.q?.trim() ?? ""
	// A lookup answers for the named tickets whatever their state or date, so it reads as the All list.
	const lookup = q ? parseHelpTicketRefs(q) : null
	const filter: Filter = lookup ? "all" : (FILTERS.find(item => item.id === params.status)?.id ?? "open")
	const active = FILTERS.find(item => item.id === filter) ?? ({ id: "open", label: "Open" } as const)
	const sinceDate = utcDay(params.since)
	const since = sinceDate ? params.since : undefined
	const order = params.order === "newest" || params.order === "oldest" ? params.order : undefined

	const [counts, { items: tickets, nextCursor }, staleCount] = await Promise.all([
		countHelpTickets(sinceDate),
		lookup
			? findHelpTickets(lookup.helpTs).then(items => ({ items, nextCursor: null }))
			: listHelpTickets(filter, { cursor: params.cursor, order, since: sinceDate }),
		countStaleHelpTickets(new Date(Date.now() - STALE_AFTER_DAYS * DAY_MS)),
	])
	const countFor = (id: Filter): number =>
		id === "open" ? counts.open : id === "closed" ? counts.closed : counts.open + counts.closed
	const notFound = lookup
		? [...lookup.helpTs.filter(ts => !tickets.some(ticket => ticket.helpTs === ts)), ...lookup.unread]
		: []
	const hrefFor = (id: Filter): Route => filterHref(id, { order, since })
	const now = await requestTime()

	const head =
		filter === "open"
			? ["Asked by", "Opened", "Waiting", "Message", "Close as"]
			: filter === "closed"
				? ["Asked by", "Opened", "Closed", "Closed by", "Took", "Reason", "Message"]
				: ["Asked by", "Opened", "Status", "Closed", "Closed by", "Reason", "Message"]

	return (
		<section className="hl-stack">
			<PageHeader
				actions={
					<AdminTabs
						countFor={item => countFor(item.id)}
						current={filter}
						hrefFor={item => hrefFor(item.id)}
						items={FILTERS}
					/>
				}
				compact
				subtitle="Questions from #half-life-help. Open tickets are still waiting on a helper; closed ones were answered in Slack."
				title="Help tickets"
			/>
			<TabKeys current={hrefFor(filter)} hrefs={tabHrefs(FILTERS, item => hrefFor(item.id))} />

			<Panel>
				{/* Keyed on the search, so a tab or reset shows its own values rather than what was last typed. */}
				<FilterBar
					footer={<span className="hl-hint">Dates are UTC. A lookup ignores the date and order.</span>}
					key={`${filter} ${since} ${order} ${q}`}
					resetHref={filterHref(filter)}
				>
					{filter !== "open" && !lookup ? <input name="status" type="hidden" value={filter} /> : null}
					<div className="hl-filter-group">
						<Field label="Opened since">
							<TextInput defaultValue={since ?? ""} name="since" type="date" />
						</Field>
						<Field label="Order">
							<Select defaultValue={order ?? ""} name="order">
								<option value="">
									{defaultHelpTicketOrder(filter) === "oldest" ? "Oldest first" : "Newest first"}
								</option>
								{defaultHelpTicketOrder(filter) === "oldest" ? (
									<option value="newest">Newest first</option>
								) : (
									<option value="oldest">Oldest first</option>
								)}
							</Select>
						</Field>
						<Field label="Look up">
							<TextInput defaultValue={q} name="q" placeholder="Links or timestamps" />
						</Field>
					</div>
				</FilterBar>
			</Panel>

			<Panel
				title={
					lookup
						? `Looked-up help tickets · ${fmtInt(tickets.length)}`
						: `${active.label} help tickets · ${fmtInt(countFor(filter))}`
				}
			>
				{notFound.length > 0 ? <p>No ticket found for: {notFound.join(", ")}</p> : null}
				{filter === "open" && staleCount > 0 ? (
					<div className="hl-row">
						<span>
							{fmtInt(staleCount)} open {staleCount === 1 ? "ticket is" : "tickets are"} older than {STALE_AFTER_DAYS}{" "}
							days.
						</span>
						<StaleTicketsButton count={staleCount} />
					</div>
				) : null}
				{tickets.length === 0 ? (
					<EmptyState>
						{lookup || since
							? "No help tickets match."
							: filter === "open"
								? "No open help tickets. Every question in #half-life-help has an answer."
								: filter === "closed"
									? "No closed help tickets yet."
									: "No help tickets yet."}
					</EmptyState>
				) : (
					<Table className="hl-table--roomy" head={head}>
						{tickets.map(ticket => (
							<TicketRow filter={filter} key={ticket.id} now={now} ticket={ticket} />
						))}
					</Table>
				)}
				{nextCursor ? (
					<p>
						<Link href={filterHref(filter, { cursor: nextCursor, order, since })}>Next page</Link>
					</p>
				) : null}
			</Panel>
		</section>
	)
}

function TicketRow({ filter, now, ticket }: { filter: Filter; now: Date; ticket: HelpTicketRow }) {
	return (
		<tr>
			<td>
				<PersonCell person={ticket.author} slackId={ticket.authorSlackId} />
			</td>
			<td className="hl-mono">{formatUtcDateTime(ticket.createdAt)}</td>
			{filter === "open" ? (
				<td className="hl-mono">{formatAgoMs(now.getTime() - ticket.createdAt.getTime())} ago</td>
			) : null}
			{filter === "closed" ? (
				<>
					<td className="hl-mono">{ticket.resolvedAt ? formatUtcDateTime(ticket.resolvedAt) : "-"}</td>
					<td>
						{ticket.closedBySlackId ? <PersonCell person={ticket.closedBy} slackId={ticket.closedBySlackId} /> : "-"}
					</td>
					<td className="hl-mono">
						{ticket.resolvedAt ? formatAgoMs(ticket.resolvedAt.getTime() - ticket.createdAt.getTime()) : "-"}
					</td>
					<td>{closeReasonLabel(ticket.closeReason)}</td>
				</>
			) : null}
			{filter === "all" ? (
				<>
					<td>{ticket.resolvedAt ? <Badge tone="muted">Closed</Badge> : <Badge tone="warning">Open</Badge>}</td>
					<td className="hl-mono">{ticket.resolvedAt ? formatUtcDateTime(ticket.resolvedAt) : "-"}</td>
					<td>
						{ticket.closedBySlackId ? <PersonCell person={ticket.closedBy} slackId={ticket.closedBySlackId} /> : "-"}
					</td>
					<td>{ticket.resolvedAt ? closeReasonLabel(ticket.closeReason) : "-"}</td>
				</>
			) : null}
			<td className="hl-mono">
				<a href={slackThreadUrl(ticket.helpChannel, ticket.helpTs)} rel="noopener noreferrer" target="_blank">
					{ticket.helpTs}
				</a>
				<div className="hl-hint" title={ticket.helpChannel}>
					{ticket.helpChannel}
				</div>
			</td>
			{filter === "open" ? (
				<td>
					<HelpTicketCloseButtons helpChannel={ticket.helpChannel} helpTs={ticket.helpTs} />
				</td>
			) : null}
		</tr>
	)
}
