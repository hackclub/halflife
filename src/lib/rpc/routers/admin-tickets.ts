import { z } from "zod"
import { AuditAction } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { STALE_AFTER_DAYS } from "@/lib/help-ticket-close"
import { Permission } from "@/lib/permissions"
import { logGateAudit } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { closeHelpTicketAsStaff, closeStaleHelpTickets } from "@/lib/site/ticket-close"
import { DAY_MS } from "@/lib/time"

/**
 * Closing help tickets from the admin tickets page, for questions nobody is going to answer in Slack: superseded, or stale.
 */

const manageTickets = writePermissionProcedure(Permission.MANAGE_USERS)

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
}
