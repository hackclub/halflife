import type { SlackHistoryMessage, SlackThreadMessage } from "./slack"
import {
	carriesResolveActions,
	PENDING_REACTION,
	REOPEN_ACTIONS_BLOCK_ID,
	RESOLVED_CONTEXT_BLOCK_ID,
	RESOLVED_REACTION,
} from "./tickets"

/**
 * The window in which a wrong-user click could clobber a thread reminder.
 *
 * The self-resolve button landed on 2026-09-09 and the missing `replace_original: false` was fixed on 2026-10-05; the upper bound pads past the fix for deploy lag, because a ticket opened just before the fix could still be clicked just after the commit landed. The lower bound is the button's landing day: no reminder existed to clobber before it. Tickets outside the window can still be audited with the script's `--all` flag.
 */
export const CLOBBERED_REMINDER_WINDOW_FROM = "2026-09-09T00:00:00.000Z"
export const CLOBBERED_REMINDER_WINDOW_TO = "2026-10-08T00:00:00.000Z"

/** Whether a Slack timestamp falls inside an ISO window given in milliseconds since the epoch. */
export function isInAuditWindow(helpTs: string, fromMs: number, toMs: number): boolean {
	const ts = Number(helpTs) * 1000
	return Number.isFinite(ts) && ts >= fromMs && ts < toMs
}

/** Dash variants collapse to a hyphen and whitespace runs to one space, so the em-dash and en-dash wordings of the same denial compare equal. */
function normalizeReminderText(text: string): string {
	return text.replaceAll(/[–—]/g, "-").replaceAll(/\s+/g, " ").trim()
}

/**
 * Every denial wording the interactions route ever sent through `response_url` without `replace_original: false`.
 *
 * The first is the 2026-09-09 original; the second and third are the same sentence before and after the workspace dash tidy; the fourth arrived with the thread helper button on 2026-09-29. A clobbered reminder's whole text is one of these, because Slack replaced the message with the response payload.
 */
export const CLOBBERED_REMINDER_TEXTS: ReadonlySet<string> = new Set(
	[
		"Only the person who opened this ticket can mark it resolved themselves.",
		`Only the person who asked can close it themselves — helpers can use "Mark as helped" right here in the thread.`,
		`Only the person who asked can close it themselves – helpers can use "Mark as helped" right here in the thread.`,
		"Only the Half Life team can resolve a ticket from the thread.",
	].map(normalizeReminderText),
)

/** Whether a message text is exactly one of the historical denials that replaced a reminder. */
export function isClobberedReminderText(text: string | undefined): boolean {
	return text !== undefined && CLOBBERED_REMINDER_TEXTS.has(normalizeReminderText(text))
}

export interface TicketDbEvidence {
	authorSlackId: string
	resolvedAt: string | null
}

export type TicketMirrorState = "queued" | "resolved-edited" | "unknown"

export interface TicketMirrorEvidence {
	/** Who the mirror says resolved it, when its resolved wording names them. */
	resolvedBy: string | null
	state: TicketMirrorState
	ts: string
}

export interface TicketThreadAuditInput {
	botUserId: string | null
	dbTicket: TicketDbEvidence | null
	helpChannel: string
	mirror: TicketMirrorEvidence | null
	replies: readonly SlackThreadMessage[]
}

export type TicketReminderCategory =
	| "candidate"
	| "clobbered-resolved"
	| "healthy-open"
	| "healthy-resolved"
	| "legacy-ack"
	| "needs-review"
	| "no-reminder"
	| "stale-resolved"
	| "unrecognized-bot-message"

export interface TicketThreadAudit {
	/** Who a separate resolved ack in the thread names, for stale-resolved threads. */
	ackResolvedBy: string | null
	ackTs: string | null
	authorId: string | null
	category: TicketReminderCategory
	dbPresent: boolean
	dbResolved: boolean
	helpChannel: string
	helpTs: string | null
	mirrorResolvedBy: string | null
	mirrorState: TicketMirrorState | null
	mirrorTs: string | null
	parentPending: boolean
	parentResolved: boolean
	reasons: string[]
	reminderText: string | null
	reminderTs: string | null
}

/** Who resolved a ticket according to its mirror: the mention in the resolved top-level text, else in the blocks' resolved note. */
function mirrorResolvedBy(message: SlackHistoryMessage): string | null {
	return (
		/Ticket resolved by <@([A-Z0-9]+)>/.exec(message.text ?? "")?.[1]
		?? /helped by <@([A-Z0-9]+)>/.exec(JSON.stringify(message.blocks ?? []))?.[1]
		?? null
	)
}

/** The queued/resolved wording of a tickets-channel mirror, read off its top-level text. */
function mirrorStateForText(text: string | undefined): TicketMirrorState {
	if (text?.startsWith("Ticket resolved by")) return "resolved-edited"
	if (text?.startsWith("New ticket from") || text?.startsWith("Reopened ticket from")) return "queued"
	return "unknown"
}

/**
 * The tickets-channel mirror for one ticket, found by the question's timestamp digits.
 *
 * A queued mirror carries the permalink in its top-level text, whose path ends in those digits; a mirror that fell back to being edited carries the permalink in its section block instead. Either way the digit string is unique to the question, so it matches wherever it appears. A queued mirror wins over a resolved-edited one when both somehow exist (a reopen posts a fresh mirror; a stale edited one should not shadow it).
 */
export function findTicketMirror(
	messages: readonly SlackHistoryMessage[],
	helpTs: string,
): TicketMirrorEvidence | null {
	const digits = helpTs.replace(".", "")
	const matches = messages.flatMap(message => {
		if (!message.ts) return []
		if (!message.text?.includes(digits) && !JSON.stringify(message.blocks ?? []).includes(digits)) return []
		return [{ resolvedBy: mirrorResolvedBy(message), state: mirrorStateForText(message.text), ts: message.ts }]
	})
	return matches.find(match => match.state === "queued") ?? matches[0] ?? null
}

/** Whether a reply was posted by the bot: its user id when known, else any bot-id-bearing message. */
function isBotMessage(message: SlackThreadMessage, botUserId: string | null): boolean {
	return botUserId ? message.user === botUserId : Boolean(message.bot_id)
}

/**
 * Who a separate resolved ack names as the helper, in either wording the tickets-channel button ever posted.
 *
 * Before 2026-10-15 that button posted its ack as a new thread message and left the reminder's buttons live, so a thread can carry both a still-open reminder and a resolved ack.
 */
function ackResolver(text: string | undefined): string | null {
	if (!text) return null
	return (
		/<@([A-Z0-9]+)> has this one sorted/.exec(text)?.[1]
		?? /You're all set — <@([A-Z0-9]+)> marked this as helped/.exec(text)?.[1]
		?? null
	)
}

/** The resolved-ack wordings posted as their own message before resolution started editing the reminder in place. */
function isLegacyAckText(text: string | undefined): boolean {
	if (!text) return false
	const normalized = normalizeReminderText(text)
	return (
		normalized.startsWith("oh! you've marked this as resolved")
		|| normalized.includes("has this one sorted")
		|| normalized.startsWith("You're all set")
		|| normalized === "Marked resolved."
	)
}

/**
 * Classify one help thread by the state of the bot's reminder inside it.
 *
 * The reminder is the bot reply carrying resolution actions, or the first bot reply when no bot reply carries any (the clobbered case, where the actions are gone). A clobbered reminder only becomes a repair candidate with positive evidence the ticket is still open: a pending reaction on the question, or a queued mirror. Evidence it already resolved (database row, resolved reaction, edited mirror) makes it `clobbered-resolved`; conflicting or missing evidence is `needs-review`, never an automatic candidate, because restoring open buttons on a closed ticket would resurrect it. A still-open reminder with a separate resolved ack in the same thread is `stale-resolved`: the tickets-channel button resolved it without editing the reminder, leaving live buttons on a closed ticket.
 */
export function classifyTicketThread(input: TicketThreadAuditInput): TicketThreadAudit {
	const parent = input.replies[0] ?? null
	const reactionNames = new Set((parent?.reactions ?? []).flatMap(reaction => (reaction.name ? [reaction.name] : [])))
	const base: TicketThreadAudit = {
		ackResolvedBy: null,
		ackTs: null,
		authorId: input.dbTicket?.authorSlackId ?? parent?.user ?? null,
		category: "no-reminder",
		dbPresent: input.dbTicket !== null,
		dbResolved: input.dbTicket !== null && input.dbTicket.resolvedAt !== null,
		helpChannel: input.helpChannel,
		helpTs: parent?.ts ?? null,
		mirrorResolvedBy: input.mirror?.resolvedBy ?? null,
		mirrorState: input.mirror?.state ?? null,
		mirrorTs: input.mirror?.ts ?? null,
		parentPending: reactionNames.has(PENDING_REACTION),
		parentResolved: reactionNames.has(RESOLVED_REACTION),
		reasons: [],
		reminderText: null,
		reminderTs: null,
	}
	if (!parent) return { ...base, reasons: ["thread read returned no parent message"] }

	const botReplies = input.replies.slice(1).filter(reply => isBotMessage(reply, input.botUserId))
	if (botReplies.length === 0) return { ...base, reasons: ["no bot reply in thread"] }

	const reminder = botReplies.find(reply => carriesResolveActions(reply.blocks)) ?? botReplies[0]
	if (!reminder) return { ...base, reasons: ["no bot reply in thread"] }
	const withReminder = { ...base, reminderText: reminder.text ?? null, reminderTs: reminder.ts ?? null }

	if (carriesResolveActions(reminder.blocks)) {
		const hasReopen = reminder.blocks?.some(block => block.block_id === REOPEN_ACTIONS_BLOCK_ID)
		if (hasReopen)
			return {
				...withReminder,
				category: "healthy-resolved",
				reasons: ["reminder carries the reopen button"],
			}
		// A separate resolved ack alongside a still-open reminder means the tickets-channel button resolved this ticket without ever editing the reminder (the pre-2026-10-15 path): the buttons are stale, not live.
		const ack = botReplies.find(reply => reply.ts !== reminder.ts && ackResolver(reply.text) !== null)
		if (ack)
			return {
				...withReminder,
				ackResolvedBy: ackResolver(ack.text),
				ackTs: ack.ts ?? null,
				category: "stale-resolved",
				reasons: ["reminder still carries the resolution buttons, but a separate bot ack already resolved this ticket"],
			}
		return {
			...withReminder,
			category: "healthy-open",
			reasons: ["reminder carries the resolution buttons"],
		}
	}
	if (reminder.blocks?.some(block => block.block_id === RESOLVED_CONTEXT_BLOCK_ID))
		return {
			...withReminder,
			category: "healthy-resolved",
			reasons: ["reminder carries the resolved note (resolved before the reopen button existed)"],
		}

	if (isClobberedReminderText(reminder.text)) {
		const openEvidence = withReminder.parentPending || input.mirror?.state === "queued"
		const resolvedEvidence =
			withReminder.dbResolved || withReminder.parentResolved || input.mirror?.state === "resolved-edited"
		if (resolvedEvidence && !openEvidence)
			return {
				...withReminder,
				category: "clobbered-resolved",
				reasons: ["reminder text is a historical denial, and the ticket already reads as resolved"],
			}
		if (openEvidence && !resolvedEvidence)
			return {
				...withReminder,
				category: "candidate",
				reasons: ["reminder text is a historical denial, and the ticket still reads as open"],
			}
		return {
			...withReminder,
			category: "needs-review",
			reasons: ["reminder text is a historical denial, but open/resolved evidence conflicts or is missing entirely"],
		}
	}

	if (isLegacyAckText(reminder.text))
		return {
			...withReminder,
			category: "legacy-ack",
			reasons: ["first bot reply is a standalone resolved ack from before in-place edits, not a clobbered reminder"],
		}
	return {
		...withReminder,
		category: "unrecognized-bot-message",
		reasons: ["first bot reply carries no actions and matches no known ack or denial wording"],
	}
}
