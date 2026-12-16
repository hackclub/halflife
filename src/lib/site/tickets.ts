import { z } from "zod"
import { STAFF_CLOSE_LABELS, type StaffCloseReason } from "@/lib/help-ticket-close"
import { deleteMessage, type SlackBlock } from "./slack"

/**
 * Everything either button (the staff-facing one in the tickets channel, or the self-resolve one in the #half-life-help thread) needs to act – carried in the button's own `value` since there's no ticket database to look it up from.
 */
export const TicketRefSchema = z.object({
	authorId: z.string(),
	helpChannel: z.string(),
	helpTs: z.string(),
	/** null when the permalink lookup failed – the ticket still posts, just
	 *
	 * * without a jump link.
	 */
	permalink: z.string().nullable(),
})
export type TicketRef = z.infer<typeof TicketRefSchema>

/**
 * The same reference as it arrives back in a button's `value`, plus the mirror's coordinates.
 *
 * Both mirror fields are optional: a button posted before the ticket moved channels still carries a usable help-thread reference, and the readers fall back to `SLACK_TICKETS_CHANNEL_ID` for the channel.
 */
export const ActionTicketRefSchema = TicketRefSchema.extend({
	ticketsChannel: z.string().optional(),
	ticketsTs: z.string().optional(),
})
export type ActionTicketRef = z.infer<typeof ActionTicketRefSchema>

export const TICKET_ACTIONS_BLOCK_ID = "ticket_actions"
export const SELF_RESOLVE_ACTIONS_BLOCK_ID = "self_resolve_actions"
/** Carries the reopen button on a resolved thread message. Its own id so resolving again strips it like the other action blocks. */
export const REOPEN_ACTIONS_BLOCK_ID = "reopen_actions"
/** Identifies the "✅ helped by" note, so reopening can take it back off. */
export const RESOLVED_CONTEXT_BLOCK_ID = "ticket_resolved"

/**
 * Everything the bot says to a participant, in one place so the voice stays one voice.
 *
 * The register is the one the other event bots used in this workspace (see `botexamples.md`): lowercase, contractions, an emoji to open, bullets when there's more than one thing to say, and a first-person narrator who is clearly a cat and is not the one doing the actual helping. Warm, a bit distracted, never institutional – the participant is reading this in a channel where they've just asked for help, and "your ticket has been flagged to the helpers" is the wrong register for that moment.
 *
 * Two things are deliberately *not* here: the tickets channel's own strings, which are read by staff rather than participants, and anything the FAQ card already says.
 */
export const HELP_THREAD_REMINDERS = `:yay-wave: hi there! i'm keeping an eye on this thread while you wait. a few things in the meantime:
• have a read of the faq below, since there's a fair chance your question's already answered in there!
• if it's about your own build, like wiring something up or picking a part, just say so and one of the hardware experts will dig in with you.
• once your question's been answered, hit a button below and i'll head off :D`

export const FAQ_CARD_TITLE = "the faq, just in case"

export const FAQ_CARD_BUTTON = "read the faq"

export const SELF_RESOLVE_BUTTON = "i've got it, thanks"

export const MARK_HELPED_BUTTON = "mark as helped"

export const REOPEN_BUTTON = "reopen ticket"

/** The workspace's custom "loading" emoji, dropped on the original question the moment its ticket is opened, so a question in #half-life-help reads as still waiting from the channel list. Same caveat as below: it's the custom emoji's exact name, and it only resolves if an emoji by that name exists in
 *
 * * the Hack Club workspace.
 */
export const PENDING_REACTION = "safari-loading"

/** The workspace's custom "done" emoji, dropped on the original question once its ticket is resolved from any of the three buttons, in place of the pending one above. Note this is the hyphenated custom-emoji name, not `:white_check_mark:` – it only resolves if an emoji by this exact name
 *
 * * exists in the Hack Club workspace.
 */
export const RESOLVED_REACTION = "white-checkbox-checkbox-checkbox"

/** Posted to the thread once a helper has answered. Mentions the helper on purpose: for them the participant hasn't had an answer yet, so this is the
 *
 * * ping that tells them it's arrived.
 */
export function helpedAck(helperId: string): string {
	return `oh! <@${helperId}> has this one sorted, so you're all set! if anything else comes up, just send another message in #half-life-help and someone'll pick it up :D`
}

/** The same beat when a ticket was closed but nobody recorded who closed it, so there is no helper to mention. Used by the needs-review repair pass, which restores those threads generically rather than inventing a closer. */
export function closedAck(): string {
	return "oh! this one's been sorted, so you're all set! if anything else comes up, just send another message in #half-life-help and someone'll pick it up :D"
}

/** The thread's note when staff close a ticket without an answer. Says why it was closed, and points the asker back to the channel if they are still stuck. */
export function staffClosedAck(reason: StaffCloseReason): string {
	if (reason === "helped") return closedAck()
	const why =
		reason === "superseded" ? "the answer has moved on since it was asked" : "it has been sitting here for a while"
	return `oh! this one's been closed, since ${why}. if you're still stuck, just send another message in #half-life-help and someone'll pick it up :D`
}

/** The same beat for the author resolving their own ticket, with no mention –
 *
 * * they'd be pinging themselves over their own click.
 */
export function selfResolvedAck(): string {
	return "oh! you've marked this as resolved. thanks for letting us know! if you need anything else, just send another message in #half-life-help and someone'll be happy to help :D"
}

/** Posted when a solved ticket is opened back up. The queue wording is deliberate: reopening puts it back in front of staff, so the message says so rather than pretending nothing changed. */
export function reopenedAck(): string {
	return "oh! this one's open again, so i've put it back in the helpers' queue, someone'll pick it up :D"
}

/** The thread's two resolution buttons, with values carrying where the tickets-channel mirror lives. Shared by ticket creation and reopening: a reopened ticket goes back to exactly the state a new one starts in, so the two cannot drift apart. The mirror ts is optional because a failed repost still reopens the thread – resolving from it then just skips the dead mirror. */
export function threadResolveActions(ref: TicketRef & { ticketsChannel: string; ticketsTs?: string }): SlackBlock {
	return {
		block_id: SELF_RESOLVE_ACTIONS_BLOCK_ID,
		elements: [
			{
				action_id: "mark_resolved_by_author",
				text: { emoji: true, text: SELF_RESOLVE_BUTTON, type: "plain_text" },
				type: "button",
				value: JSON.stringify(ref),
			},
			{
				action_id: "mark_helped_from_thread",
				style: "primary",
				text: { emoji: true, text: MARK_HELPED_BUTTON, type: "plain_text" },
				type: "button",
				value: JSON.stringify(ref),
			},
		],
		type: "actions",
	}
}

/** The FAQ card block on a fresh ticket's reminder. Its own builder so the live events route and the clobbered-reminder repair script post and restore byte-identical cards rather than drifting apart. */
export function faqCard(): SlackBlock {
	return {
		actions: [
			{
				action_id: "faq_link_click",
				text: {
					text: FAQ_CARD_BUTTON,
					type: "plain_text",
				},
				type: "button",
				url: "https://hackclub.enterprise.slack.com/docs/T0266FRGM/F0C0Q6UEPCH",
			},
		],
		icon: {
			alt_text: "Gato",
			image_url: "https://user-cdn.hackclub-assets.com/01a087a6-3340-75f4-bed9-26f40c4fffe7/gato_schematic.png",
			type: "image",
		},
		title: {
			text: FAQ_CARD_TITLE,
			type: "mrkdwn",
			verbatim: false,
		},
		type: "card",
	}
}

/** Every block on a fresh ticket's thread reminder: the reminders section, the FAQ card, and the two resolution buttons. Shared by ticket creation and the repair script that restores clobbered reminders to exactly this open state. */
export function threadReminderBlocks(ref: TicketRef & { ticketsChannel: string; ticketsTs?: string }): SlackBlock[] {
	return [
		{
			text: {
				text: HELP_THREAD_REMINDERS,
				type: "mrkdwn",
			},
			type: "section",
		},
		faqCard(),
		threadResolveActions(ref),
	]
}

/** The single reopen button for a resolved thread message. The value carries the full ticket ref so reopening needs no database read to rebuild the buttons. */
export function reopenActions(ref: TicketRef & { ticketsChannel: string }): SlackBlock {
	return {
		block_id: REOPEN_ACTIONS_BLOCK_ID,
		elements: [
			{
				action_id: "reopen_ticket",
				text: { emoji: true, text: REOPEN_BUTTON, type: "plain_text" },
				type: "button",
				value: JSON.stringify(ref),
			},
		],
		type: "actions",
	}
}

/** Links to the original rather than copying it: a quoted copy can't be replied to, so the useful thing to hand a helper is a jump link into the thread. The permalink also rides in the message's top-level `text` (Slack only unfurls links there, never inside blocks) so it previews the original
 *
 * * message where unfurling is available.
 */
export function ticketSection(ref: TicketRef): SlackBlock {
	return {
		text: {
			text: ref.permalink
				? `*Ticket* from <@${ref.authorId}> in <#${ref.helpChannel}>: <${ref.permalink}|open the thread>`
				: `*Ticket* from <@${ref.authorId}> in <#${ref.helpChannel}>`,
			type: "mrkdwn",
		},
		type: "section",
	}
}

/** A quiet line under a new ticket saying whether the asker has been here before, and how often. Read by staff in the tickets channel, so it stays
 *
 * * plain rather than in the cat's voice.
 */
export function ticketHistory(authorId: string, priorTickets: number): SlackBlock {
	const prior =
		priorTickets === 0 ? "first ticket" : `${priorTickets} previous ${priorTickets === 1 ? "ticket" : "tickets"}`
	return {
		elements: [{ text: `${prior} from <@${authorId}>`, type: "mrkdwn" }],
		type: "context",
	}
}

/** The resolved note. A null closer (a ticket closed before anyone recorded who, restored generically by the needs-review repair) names the team instead of inventing a helper. */
export function resolvedContext(byUserId: string | null, note?: string): SlackBlock {
	return {
		block_id: RESOLVED_CONTEXT_BLOCK_ID,
		elements: [
			{
				text: `✅ helped by ${byUserId ? `<@${byUserId}>` : "the Half Life team"}${note ? `: ${note}` : ""}`,
				type: "mrkdwn",
			},
		],
		type: "context",
	}
}

/** Whether a thread message is the bot's reminder carrying the resolution buttons – the one both "Mark as helped" buttons rewrite. Matches the open buttons or the reopen button a resolved thread carries, so the tickets-channel handler still finds the message when a second resolution races the first. */
export function carriesResolveActions(blocks: SlackBlock[] | undefined): boolean {
	return Boolean(
		blocks?.some(
			block => block.block_id === SELF_RESOLVE_ACTIONS_BLOCK_ID || block.block_id === REOPEN_ACTIONS_BLOCK_ID,
		),
	)
}

/** The blocks a message keeps once its resolution buttons and any earlier resolved note are taken off. */
function withoutResolveBlocks(blocks: SlackBlock[] | undefined): SlackBlock[] {
	return (blocks ?? []).filter(
		block =>
			block.block_id !== TICKET_ACTIONS_BLOCK_ID
			&& block.block_id !== SELF_RESOLVE_ACTIONS_BLOCK_ID
			&& block.block_id !== REOPEN_ACTIONS_BLOCK_ID
			&& block.block_id !== RESOLVED_CONTEXT_BLOCK_ID,
	)
}

/** Strips whichever action blocks are present and appends a resolved note plus a reopen button – shared by all three resolution buttons since a message only ever carries one action block. The reopen button rides the same ref the resolution just consumed, so reopening rebuilds from it. */
export function resolveBlocks(
	blocks: SlackBlock[] | undefined,
	byUserId: string | null,
	note?: string,
	ref?: TicketRef & { ticketsChannel: string },
): SlackBlock[] {
	const kept = withoutResolveBlocks(blocks)
	kept.push(resolvedContext(byUserId, note))
	if (ref) kept.push(reopenActions(ref))
	return kept
}

/** The note a staff close leaves on the thread. Carries the resolved block's id, so reopening strips it like any other resolved note. */
export function staffClosedContext(reason: StaffCloseReason): SlackBlock {
	if (reason === "helped") return resolvedContext(null)
	return {
		block_id: RESOLVED_CONTEXT_BLOCK_ID,
		elements: [
			{ text: `🗂 closed by the Half Life team, as ${STAFF_CLOSE_LABELS[reason].toLowerCase()}`, type: "mrkdwn" },
		],
		type: "context",
	}
}

/** The staff-close counterpart of `resolveBlocks`: the same buttons come off, the closed note and a reopen button go on. */
export function staffCloseBlocks(
	blocks: SlackBlock[] | undefined,
	reason: StaffCloseReason,
	ref?: TicketRef & { ticketsChannel: string },
): SlackBlock[] {
	const kept = withoutResolveBlocks(blocks)
	kept.push(staffClosedContext(reason))
	if (ref) kept.push(reopenActions(ref))
	return kept
}

/** Reopens a resolved thread message: the reopen button and the resolved note come off, the two resolution buttons go back on with the fresh mirror reference. Anything else on the message – reminders, FAQ card – stays exactly where it was. */
export function reopenBlocks(
	blocks: SlackBlock[] | undefined,
	ref: TicketRef & { ticketsChannel: string; ticketsTs?: string },
): SlackBlock[] {
	const kept = (blocks ?? []).filter(
		block => block.block_id !== REOPEN_ACTIONS_BLOCK_ID && block.block_id !== RESOLVED_CONTEXT_BLOCK_ID,
	)
	kept.push(threadResolveActions(ref))
	return kept
}

/**
 * Takes a resolved ticket's mirror out of the tickets channel, and reports whether it's actually gone.
 *
 * The channel is a queue: a ticket that arrives there wants help, and one that's answered has nothing left to ask. Deleting rather than striking through keeps the queue honest, and it's safe because the mirror is a message the bot posted itself – `chat.delete` needs no extra scope for it. The record isn't lost: the `#half-life-help` thread keeps the question and the "you're all set" ack, which is where anyone would go looking.
 *
 * False means the removal didn't land, and is the caller's cue to fall back to editing the message into its resolved state. A ticket must never be left sitting in the queue with a live button just because the delete failed, so the fallback is a floor on reliability, not a nicety. `message_not_found` counts as gone – a ticket can be resolved from either the tickets channel or the help thread, so the second arrival is told the message is already gone, which is the outcome we wanted.
 */
export async function deleteTicketMessage(channel: string, ts: string): Promise<boolean> {
	const result = await deleteMessage(channel, ts)
	return result.ok || result.error === "message_not_found"
}
