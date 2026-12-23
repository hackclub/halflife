import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { AuditAction } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { STALE_AFTER_DAYS } from "@/lib/help-ticket-close"
import { paginationQuery } from "@/lib/pagination"
import { hasRole, Permission, Role } from "@/lib/permissions"
import { type HelpTicketRow, listHelpTickets as listTicketRows } from "@/lib/queries/admin-tickets"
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
	 * One page of help tickets, as the admin tickets page lists them. Open tickets come oldest first, so the longest-waiting question leads; closed ones most recently closed first.
	 */
	listHelpTickets: viewTickets
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					"List help tickets (participant questions asked in Slack). status: open (default, oldest first), closed (most recently closed first), or all. Each item has the asker and, where set, who closed it and why. Pass nextCursor back as cursor for the next page.",
			}),
		)
		.input(helpTicketsListQuery)
		.handler(async ({ context, input }) => {
			const { cursor, limit, status } = input
			const { roles } = context.gate
			const includePii = hasRole(roles, Role.ADMIN) || hasRole(roles, Role.AUDITOR)
			const page = await listTicketRows(status, { cursor, limit })
			return { items: page.items.map(ticket => toTicketJson(ticket, includePii)), nextCursor: page.nextCursor }
		}),
}
