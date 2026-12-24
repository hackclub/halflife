import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { AuditAction } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { STALE_AFTER_DAYS } from "@/lib/help-ticket-close"
import { MAX_LIMIT, paginationQuery } from "@/lib/pagination"
import { hasRole, Permission, Role } from "@/lib/permissions"
import {
	countHelpTickets,
	findHelpTickets,
	type HelpTicketRow,
	listHelpTickets as listTicketRows,
} from "@/lib/queries/admin-tickets"
import { slackThreadUrl } from "@/lib/routes"
import { logGateAudit } from "@/lib/rpc/router-helpers"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import { closeHelpTicketAsStaff, closeStaleHelpTickets } from "@/lib/site/ticket-close"
import { DAY_MS } from "@/lib/time"

/**
 * Closing help tickets from the admin tickets page, for questions nobody is going to answer in Slack: superseded, or stale.
 */

const manageTickets = writePermissionProcedure(Permission.MANAGE_USERS)
const viewTickets = permissionProcedure(Permission.VIEW_USERS)

const helpTicketsListQuery = paginationQuery.extend({
	helpTs: z.array(z.string().min(1)).min(1).max(MAX_LIMIT).optional(),
	order: z.enum(["newest", "oldest"]).optional(),
	since: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
	status: z.enum(["all", "closed", "open"]).default("open"),
})

/** A ticket as the tools return it: dates as ISO text, and each person named where an account holds their Slack ID. The ids themselves are for the roles that may read PII, as in the user directory. */
function toTicketJson(ticket: HelpTicketRow, includePii: boolean) {
	return {
		author: ticket.author,
		authorSlackId: includePii ? ticket.authorSlackId : null,
		closedBy: ticket.closedBy,
		closedBySlackId: includePii ? ticket.closedBySlackId : null,
		closeReason: ticket.closeReason,
		createdAt: ticket.createdAt.toISOString(),
		helpChannel: ticket.helpChannel,
		helpTs: ticket.helpTs,
		id: ticket.id,
		resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
		threadUrl: slackThreadUrl(ticket.helpChannel, ticket.helpTs),
	}
}

const closeTicketInput = z.object({
	helpChannel: z.string().min(1),
	helpTs: z.string().min(1),
	reason: z.enum(["helped", "superseded", "stale"]),
})

export const adminTicketsRouter = {
	/** Close one open help ticket without an answer, as superseded or stale. */
	closeHelpTicket: manageTickets.input(closeTicketInput).handler(async ({ context, input }) => {
		const closed = await closeHelpTicketAsStaff({
			closedById: context.gate.user.id,
			helpChannel: input.helpChannel,
			helpTs: input.helpTs,
			reason: input.reason,
		})
		if (!closed) throw new HttpError("CONFLICT", "This ticket is already closed")

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_CLOSE_HELP_TICKET,
			metadata: { reason: input.reason },
			targetId: input.helpTs,
			targetType: "HelpTicket",
		})
		return { closed: true }
	}),

	/** Close the oldest open tickets asked more than `STALE_AFTER_DAYS` ago, as stale, a page's worth at a time. */
	closeStaleTickets: manageTickets.handler(async ({ context }) => {
		const closed = await closeStaleHelpTickets({
			closedById: context.gate.user.id,
			cutoff: new Date(Date.now() - STALE_AFTER_DAYS * DAY_MS),
		})

		for (const ticket of closed)
			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_CLOSE_HELP_TICKET,
				metadata: { bulk: true, reason: "stale" },
				targetId: ticket.helpTs,
				targetType: "HelpTicket",
			})
		return { closed: closed.length }
	}),
	/**
	 * One page of help tickets, as the admin tickets page lists them, or the named ones when `helpTs` is given. Open tickets come oldest first unless asked otherwise, so the longest-waiting question leads.
	 */
	listHelpTickets: viewTickets
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					"List or look up help tickets (participant questions asked in Slack). status: open (default), closed, or all. order: oldest or newest, by when asked (by when closed for status closed); default is oldest for open, newest otherwise. since: an ISO date or date-time (UTC), keeping only tickets asked at or after it. total counts every ticket matching status and since, across all pages. Pass nextCursor back as cursor, with the same other inputs, for the next page. To check particular tickets, pass helpTs (up to 100 Slack message timestamps): every other input is ignored, items holds those found, open or closed, and lookup says open, closed or not_found for each. Each item has the asker, a threadUrl and, where set, who closed it and why.",
			}),
		)
		.input(helpTicketsListQuery)
		.handler(async ({ context, input }) => {
			const { cursor, helpTs, limit, order, since, status } = input
			const { roles } = context.gate
			const includePii = hasRole(roles, Role.ADMIN) || hasRole(roles, Role.AUDITOR)
			const toJson = (ticket: HelpTicketRow) => toTicketJson(ticket, includePii)

			if (helpTs) {
				const found = await findHelpTickets(helpTs)
				return {
					items: found.map(toJson),
					lookup: helpTs.map(ts => {
						const ticket = found.find(row => row.helpTs === ts)
						if (!ticket) return { helpTs: ts, state: "not_found" }
						return { helpTs: ts, state: ticket.resolvedAt ? "closed" : "open" }
					}),
					nextCursor: null,
					total: found.length,
				}
			}

			const sinceDate = since ? new Date(since) : undefined
			const [page, counts] = await Promise.all([
				listTicketRows(status, { cursor, limit, order, since: sinceDate }),
				countHelpTickets(sinceDate),
			])
			return {
				items: page.items.map(toJson),
				nextCursor: page.nextCursor,
				total: status === "all" ? counts.open + counts.closed : counts[status],
			}
		}),
}
