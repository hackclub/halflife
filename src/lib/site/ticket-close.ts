import "server-only"

import { z } from "zod"
import { describeError } from "@/lib/errors"
import { BULK_CLOSE_LIMIT, type StaffCloseReason } from "@/lib/help-ticket-close"
import db from "@/lib/prisma8"
import { listStaleHelpTickets } from "@/lib/queries/admin-tickets"
import {
	addReaction,
	getThreadReplies,
	removeReaction,
	type SlackBlock,
	type SlackThreadMessage,
	updateMessage,
} from "./slack"
import { resolveHelpTicket } from "./ticket-store"
import {
	type ActionTicketRef,
	ActionTicketRefSchema,
	carriesResolveActions,
	deleteTicketMessage,
	PENDING_REACTION,
	RESOLVED_REACTION,
	staffCloseBlocks,
	staffClosedAck,
	type TicketRef,
	ticketSection,
} from "./tickets"

/** The buttons a reminder or mirror carries, whichever of them the message has, so the ticket reference can be read back from them. */
const REF_ACTIONS: ReadonlySet<string> = new Set([
	"mark_resolved_by_author",
	"mark_helped_from_thread",
	"reopen_ticket",
])

const ButtonSchema = z.object({ action_id: z.string(), value: z.string().optional() })

/** The ticket reference a reminder's own buttons carry: where the tickets-channel mirror lives, and what reopening rebuilds from. Null for a reminder too old or too mangled to carry one. */
function refFromBlocks(blocks: SlackBlock[] | undefined): ActionTicketRef | null {
	for (const block of blocks ?? []) {
		const elements = z.array(z.unknown()).safeParse(block.elements)
		if (!elements.success) continue
		for (const element of elements.data) {
			const button = ButtonSchema.safeParse(element)
			if (!button.success || !REF_ACTIONS.has(button.data.action_id) || !button.data.value) continue
			try {
				const ref = ActionTicketRefSchema.safeParse(JSON.parse(button.data.value))
				if (ref.success) return ref.data
			} catch {
				// A malformed value is just a button without a reference, and the next one may still carry one.
			}
		}
	}
	return null
}

/** The reopen button needs the tickets channel, which an old reference may not carry. Falls back to the configured channel, and to no reopen button when there is none. */
function reopenRefFor(ref: ActionTicketRef): (TicketRef & { ticketsChannel: string }) | undefined {
	const ticketsChannel = ref.ticketsChannel ?? process.env.SLACK_TICKETS_CHANNEL_ID
	if (!ticketsChannel) return undefined
	return {
		authorId: ref.authorId,
		helpChannel: ref.helpChannel,
		helpTs: ref.helpTs,
		permalink: ref.permalink,
		ticketsChannel,
	}
}

/** Logs one failed Slack side-effect. The database has already moved by the time these run, so a failure here is reported, not thrown. */
function reportFailure(action: string, err: unknown): void {
	console.error(`${action}: ${describeError(err)}`)
}

/** Same reaction swap the Slack buttons make: the loading emoji comes off the question and the done one goes on. Best-effort, each call guarded alone. */
async function reactClosed(helpChannel: string, helpTs: string): Promise<void> {
	try {
		await removeReaction(helpChannel, helpTs, PENDING_REACTION)
	} catch (err) {
		reportFailure("Failed to clear the pending reaction", err)
	}
	try {
		await addReaction(helpChannel, helpTs, RESOLVED_REACTION)
	} catch (err) {
		reportFailure("Failed to add resolved reaction", err)
	}
}

/**
 * Takes the mirror out of the tickets channel. The fallback edits it into a closed note if the delete fails, so a closed ticket never sits in the queue with a live button.
 */
async function clearMirror(ref: ActionTicketRef, channel: string, ts: string, reason: StaffCloseReason): Promise<void> {
	try {
		if (await deleteTicketMessage(channel, ts)) return
		await updateMessage(channel, ts, `Ticket closed by the Half Life team, as ${reason}`, [
			ticketSection(ref),
			...staffCloseBlocks(undefined, reason),
		])
	} catch (err) {
		reportFailure("Failed to clear the tickets-channel message", err)
	}
}

/**
 * Rewrites the help thread and clears the mirror for a ticket closed from the admin tickets page. Only what the Slack buttons would have left behind: the reminder is restated as closed with a reopen button, and the mirror leaves the queue. Every Slack call is best-effort, since the database has already recorded the close.
 */
async function closeInSlack(helpChannel: string, helpTs: string, reason: StaffCloseReason): Promise<void> {
	let replies: SlackThreadMessage[]
	try {
		replies = await getThreadReplies(helpChannel, helpTs)
	} catch (err) {
		reportFailure(`Failed to read help thread ${helpTs} for a staff close`, err)
		return
	}

	const reminder = replies.find(reply => carriesResolveActions(reply.blocks))
	if (!reminder?.ts) {
		console.error(`staff close found no reminder to rewrite in thread ${helpTs}`)
		return
	}

	const ref = refFromBlocks(reminder.blocks)
	try {
		await updateMessage(
			helpChannel,
			reminder.ts,
			staffClosedAck(reason),
			staffCloseBlocks(reminder.blocks, reason, ref ? reopenRefFor(ref) : undefined),
		)
	} catch (err) {
		reportFailure(`Failed to mark help thread ${helpTs} as closed`, err)
	}

	const ticketsChannel = ref?.ticketsChannel ?? process.env.SLACK_TICKETS_CHANNEL_ID
	if (ref && ticketsChannel && ref.ticketsTs) await clearMirror(ref, ticketsChannel, ref.ticketsTs, reason)
	await reactClosed(helpChannel, helpTs)
}

/**
 * Closes one open ticket as staff, without an answer: the database first, so a second close loses the race and changes nothing, then the thread and the queue.
 *
 * Returns false when the ticket was already closed, and true once it has been closed here. A ticket with no database row (asked before the table existed) still gets its Slack side, so it can be cleared like any other.
 */
export async function closeHelpTicketAsStaff(input: {
	closedById: string
	helpChannel: string
	helpTs: string
	reason: StaffCloseReason
}): Promise<boolean> {
	const row = await db.orm.public.HelpTicket.where({ helpChannel: input.helpChannel, helpTs: input.helpTs })
		.select("resolvedAt")
		.first()
	if (row?.resolvedAt) return false

	const closer = await db.orm.public.User.whereUnique({ id: input.closedById }).select("slackId").first()
	const changed = await resolveHelpTicket({
		closeReason: input.reason,
		helpChannel: input.helpChannel,
		helpTs: input.helpTs,
		resolvedBy: closer?.slackId ?? null,
	})
	// A row that exists but changed nothing means a concurrent close got there first.
	if (row && !changed) return false

	await closeInSlack(input.helpChannel, input.helpTs, input.reason)
	return true
}

/**
 * Closes the oldest open tickets asked before `cutoff`, as stale, up to `BULK_CLOSE_LIMIT`. Returns the tickets this call actually closed, so the caller audits exactly those.
 */
export async function closeStaleHelpTickets(input: {
	closedById: string
	cutoff: Date
}): Promise<{ helpChannel: string; helpTs: string }[]> {
	const closed: { helpChannel: string; helpTs: string }[] = []
	for (const ticket of await listStaleHelpTickets(input.cutoff, BULK_CLOSE_LIMIT)) {
		const done = await closeHelpTicketAsStaff({
			closedById: input.closedById,
			helpChannel: ticket.helpChannel,
			helpTs: ticket.helpTs,
			reason: "stale",
		})
		if (done) closed.push(ticket)
	}
	return closed
}
