import "server-only"
import { displayName } from "@/lib/display-name"
import { encodeCursor, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** Which tickets a list shows: still waiting, answered, or both. */
export type HelpTicketState = "all" | "closed" | "open"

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

/**
 * The help tickets in one state, with the asker and closer named where an account holds their Slack ID.
 *
 * Open tickets run oldest first, so the longest-waiting question sits at the top of the queue; closed ones run most recently closed first, so a ticket just answered is the first thing seen. All runs newest first. Cursor-paged on whichever column orders the list, like the reports queue.
 */
export async function listHelpTickets(
	state: HelpTicketState,
	opts: { cursor?: string; limit?: number } = {},
): Promise<{ items: HelpTicketRow[]; nextCursor: string | null }> {
	const limit = opts.limit ?? 50
	const position = readCursor(opts.cursor)

	let filtered = db.orm.public.HelpTicket.select(
		"authorSlackId",
		"createdAt",
		"helpChannel",
		"helpTs",
		"id",
		"resolvedAt",
		"resolvedBy",
	)
	if (state === "open") filtered = filtered.where(ticket => ticket.resolvedAt.isNull())
	if (state === "closed") filtered = filtered.where(ticket => ticket.resolvedAt.isNotNull())

	const ordered =
		state === "open"
			? filtered.orderBy([ticket => ticket.createdAt.asc(), ticket => ticket.id.asc()])
			: state === "closed"
				? filtered.orderBy([ticket => ticket.resolvedAt.desc(), ticket => ticket.id.desc()])
				: filtered.orderBy([ticket => ticket.createdAt.desc(), ticket => ticket.id.desc()])

	// A cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged = position?.at
		? state === "closed"
			? ordered.cursor({ id: position.id, resolvedAt: formatDbTimestamp(position.at) })
			: ordered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
		: ordered
	const rows = await paged.limit(limit + 1).all()

	const people = await peopleBySlackId([
		...rows.map(row => row.authorSlackId),
		...rows.flatMap(row => (row.resolvedBy ? [row.resolvedBy] : [])),
	])
	const items = rows.slice(0, limit).map(row => ({
		author: people.get(row.authorSlackId) ?? null,
		authorSlackId: row.authorSlackId,
		closedBy: row.resolvedBy ? (people.get(row.resolvedBy) ?? null) : null,
		closedBySlackId: row.resolvedBy,
		createdAt: parseDbTimestamp(row.createdAt),
		helpChannel: row.helpChannel,
		helpTs: row.helpTs,
		id: row.id,
		resolvedAt: parseNullableTimestamp(row.resolvedAt),
	}))
	const last = items.at(-1)
	return {
		items,
		nextCursor:
			rows.length > limit && last
				? encodeCursor({ at: state === "closed" ? last.resolvedAt : last.createdAt, id: last.id })
				: null,
	}
}

/** How many tickets are open and how many are closed, for the page's filter chips and the overview counter. */
export async function countHelpTickets(): Promise<{ closed: number; open: number }> {
	const [open, closed] = await Promise.all([
		db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNull()).aggregate(a => ({ count: a.count() })),
		db.orm.public.HelpTicket.where(ticket => ticket.resolvedAt.isNotNull()).aggregate(a => ({ count: a.count() })),
	])
	return { closed: closed.count, open: open.count }
}
