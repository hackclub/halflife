import "server-only"
import { displayName } from "@/lib/display-name"
import { buildHelpTicketOverview, type HelpTicketOverview } from "@/lib/help-ticket-overview"
import { pageResult, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { getSlackUserNames } from "@/lib/site/slack"
import { DAY_MS, formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** Which tickets a list shows: still waiting, answered, or both. */
export type HelpTicketState = "all" | "closed" | "open"

/** Which end of a list comes first, by when the ticket was opened, or by when it closed in the closed list. */
export type HelpTicketOrder = "newest" | "oldest"

/** The order a list runs in when none is asked for: the open queue leads with the longest wait, the rest with the latest. */
export const defaultHelpTicketOrder = (state: HelpTicketState): HelpTicketOrder =>
	state === "open" ? "oldest" : "newest"

/** The account behind a Slack ID, when one is on file. */
export interface HelpTicketPerson {
	id: string
	name: string | null
}

/** One ticket as the admin list shows it: who asked, when, and who closed it. */
export interface HelpTicketRow {
	author: HelpTicketPerson | null
	authorSlackId: string
	closedBy: HelpTicketPerson | null
	closedBySlackId: string | null
	closeReason: string | null
	createdAt: Date
	helpChannel: string
	helpTs: string
	id: string
	resolvedAt: Date | null
}

/** The accounts holding each Slack ID, read in one query. Slack IDs with no account are absent from the map. */
async function peopleBySlackId(slackIds: readonly string[]): Promise<Map<string, HelpTicketPerson>> {
	const ids = [...new Set(slackIds)]
	if (ids.length === 0) return new Map()
	const rows = await db.orm.public.User.where(user => user.slackId.in(ids))
		.select("displayName", "id", "name", "slackId")
		.all()
	return new Map(
		rows.flatMap(user => (user.slackId ? [[user.slackId, { id: user.id, name: displayName(user) }] as const] : [])),
	)
}

const ticketRows = () =>
	db.orm.public.HelpTicket.select(
		"authorSlackId",
		"closeReason",
		"createdAt",
		"helpChannel",
		"helpTs",
		"id",
		"resolvedAt",
		"resolvedBy",
	)

type StoredTicket = Awaited<ReturnType<ReturnType<typeof ticketRows>["all"]>>[number]

/** Stored rows as the lists show them, with every asker and closer named in one read. */
async function toTicketRows(rows: readonly StoredTicket[]): Promise<HelpTicketRow[]> {
	const people = await peopleBySlackId([
		...rows.map(row => row.authorSlackId),
		...rows.flatMap(row => (row.resolvedBy ? [row.resolvedBy] : [])),
	])
	return rows.map(row => ({
		author: people.get(row.authorSlackId) ?? null,
		authorSlackId: row.authorSlackId,
		closedBy: row.resolvedBy ? (people.get(row.resolvedBy) ?? null) : null,
		closedBySlackId: row.resolvedBy,
		closeReason: row.closeReason,
		createdAt: parseDbTimestamp(row.createdAt),
		helpChannel: row.helpChannel,
		helpTs: row.helpTs,
		id: row.id,
		resolvedAt: parseNullableTimestamp(row.resolvedAt),
	}))
}

/**
 * The help tickets in one state, with the asker and closer named where an account holds their Slack ID.
 *
 * Unless `order` says otherwise, open tickets run oldest first, so the longest-waiting question sits at the top of the queue; closed ones run most recently closed first, so a ticket just answered is the first thing seen. All runs newest first. `since` keeps only tickets opened at or after it. Cursor-paged on whichever column orders the list, like the reports queue.
 */
export async function listHelpTickets(
	state: HelpTicketState,
	opts: { cursor?: string; limit?: number; order?: HelpTicketOrder; since?: Date } = {},
): Promise<{ items: HelpTicketRow[]; nextCursor: string | null }> {
	const limit = opts.limit ?? 50
	const position = readCursor(opts.cursor)
	const ascending = (opts.order ?? defaultHelpTicketOrder(state)) === "oldest"

	let filtered = ticketRows()
	if (state === "open") filtered = filtered.where(ticket => ticket.resolvedAt.isNull())
	if (state === "closed") filtered = filtered.where(ticket => ticket.resolvedAt.isNotNull())
	if (opts.since) {
		const sinceText = formatDbTimestamp(opts.since)
		filtered = filtered.where(ticket => ticket.createdAt.gte(sinceText))
	}

	const ordered =
		state === "closed"
			? filtered.orderBy([
					ticket => (ascending ? ticket.resolvedAt.asc() : ticket.resolvedAt.desc()),
					ticket => (ascending ? ticket.id.asc() : ticket.id.desc()),
				])
			: filtered.orderBy([
					ticket => (ascending ? ticket.createdAt.asc() : ticket.createdAt.desc()),
					ticket => (ascending ? ticket.id.asc() : ticket.id.desc()),
				])

	// A cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged = position?.at
		? state === "closed"
			? ordered.cursor({ id: position.id, resolvedAt: formatDbTimestamp(position.at) })
			: ordered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
		: ordered
	const rows = await paged.limit(limit + 1).all()

	const page = pageResult(rows, limit, {
		at: row => (state === "closed" ? parseNullableTimestamp(row.resolvedAt) : parseDbTimestamp(row.createdAt)),
		column: state === "closed" ? "resolvedAt" : "createdAt",
		direction: ascending ? "asc" : "desc",
	})
	return { items: await toTicketRows(page.items), nextCursor: page.nextCursor }
}

/** The tickets with these message timestamps, open or closed, newest first. A timestamp with no ticket is absent. */
export async function findHelpTickets(helpTs: readonly string[]): Promise<HelpTicketRow[]> {
	if (helpTs.length === 0) return []
	const rows = await ticketRows()
		.where(ticket => ticket.helpTs.in([...helpTs]))
		.orderBy([ticket => ticket.createdAt.desc(), ticket => ticket.id.desc()])
		.all()
	return toTicketRows(rows)
}

/**
 * How many tickets are open and how many are closed, for the tickets page's filter chips and the overview counter.
 * `since`, when given, counts only tickets opened at or after it, in both states: the overview passes seven days ago, so its open figure is the recent backlog rather than every ticket ever left open, while the tickets page passes nothing and its chips keep matching the lists they head.
 */
/** The overview counter: tickets from the last seven days, in both states. */
export function countRecentHelpTickets(): Promise<{ closed: number; open: number }> {
	return countHelpTickets(new Date(Date.now() - 7 * DAY_MS))
}

export async function countHelpTickets(since?: Date): Promise<{ closed: number; open: number }> {
	const sinceText = since ? formatDbTimestamp(since) : null
	let openTickets = db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNull())
	let closedTickets = db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNotNull())
	if (sinceText) {
		openTickets = openTickets.where(ticket => ticket.createdAt.gte(sinceText))
		closedTickets = closedTickets.where(ticket => ticket.createdAt.gte(sinceText))
	}
	const [open, closed] = await Promise.all([
		openTickets.aggregate(a => ({ count: a.count() })),
		closedTickets.aggregate(a => ({ count: a.count() })),
	])
	return { closed: closed.count, open: open.count }
}

/** Open tickets opened before `cutoff`: the backlog the bulk close works through, and how many it has left. */
export async function countStaleHelpTickets(cutoff: Date): Promise<number> {
	const { count } = await db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNull())
		.where(ticket => ticket.createdAt.lt(formatDbTimestamp(cutoff)))
		.aggregate(a => ({ count: a.count() }))
	return count
}

/** The oldest open tickets opened before `cutoff`, longest-waiting first, up to `limit`. */
export async function listStaleHelpTickets(
	cutoff: Date,
	limit: number,
): Promise<{ helpChannel: string; helpTs: string }[]> {
	const rows = await db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNull())
		.where(ticket => ticket.createdAt.lt(formatDbTimestamp(cutoff)))
		.select("helpChannel", "helpTs")
		.orderBy([ticket => ticket.createdAt.asc(), ticket => ticket.id.asc()])
		.limit(limit)
		.all()
	return rows
}

/** The overview figures with the names to dress them in: every Slack ID on the board, labelled and linked where an account holds it. */
export interface HelpTicketOverviewData {
	/** Account name, then (for helpers, whose Slack names are fetched) Slack display name, then the Slack ID itself. */
	labelFor(slackId: string): string
	overview: HelpTicketOverview
	personFor(slackId: string): HelpTicketPerson | null
}

/**
 * Everything the admin overview's help-tickets tab reads: every ticket on file, reduced by `buildHelpTicketOverview`
 * (which owns the windows and the recent-backlog rule), with each board member named.
 *
 * Names follow the tickets list itself: the account behind a Slack ID where one holds it. Helpers additionally fall
 * back to their Slack display name, fetched only for closers – a board of a handful of staff, unlike every asker who
 * has ever passed through the channel. A failed Slack lookup comes back as a `<@id>` mention, which only renders in
 * Slack, so it is treated as no name.
 */
export async function getHelpTicketOverview(now: Date = new Date()): Promise<HelpTicketOverviewData> {
	const [{ programTimezone }, rows] = await Promise.all([
		getProgramSettings(),
		db.orm.public.HelpTicket.select(
			"authorSlackId",
			"closeReason",
			"createdAt",
			"id",
			"resolvedAt",
			"resolvedBy",
		).all(),
	])
	const overview = buildHelpTicketOverview(
		rows.map(row => ({
			authorSlackId: row.authorSlackId,
			closedBySlackId: row.resolvedBy,
			closeReason: row.closeReason,
			createdAt: parseDbTimestamp(row.createdAt),
			id: row.id,
			resolvedAt: parseNullableTimestamp(row.resolvedAt),
		})),
		now,
		programTimezone,
	)

	const slackIds = [...new Set([...overview.helpers.map(h => h.slackId), ...overview.askers.map(a => a.slackId)])]
	const people = await peopleBySlackId(slackIds)
	const slackNames = await getSlackUserNames(overview.helpers.map(h => h.slackId).filter(id => !people.has(id)))

	function labelFor(slackId: string): string {
		const accountName = people.get(slackId)?.name
		if (accountName) return accountName
		const slackName = slackNames.get(slackId)
		return slackName && !slackName.startsWith("<@") ? slackName : slackId
	}

	return {
		labelFor,
		overview,
		personFor: slackId => people.get(slackId) ?? null,
	}
}
