import { describeError } from "../../src/lib/errors"
import db from "../../src/lib/prisma8"
import { getBotUserId, getThreadReplies, listChannelHistory, type SlackHistoryMessage } from "../../src/lib/site/slack"
import {
	CLOBBERED_REMINDER_WINDOW_FROM,
	CLOBBERED_REMINDER_WINDOW_TO,
	classifyTicketThread,
	findTicketMirror,
	isInAuditWindow,
	type TicketThreadAudit,
} from "../../src/lib/site/ticket-reminder-audit"
import { isTicketOpeningMessage } from "../../src/lib/site/ticket-store"
import { delay, withSlackRetry } from "./slack-retry"

export interface TicketReminderAuditRun {
	audits: TicketThreadAudit[]
	failures: { error: string; helpTs: string }[]
	helpExhausted: boolean
	threadCount: number
	ticketsExhausted: boolean
}

/**
 * Read and classify every help thread in the clobber window (or every thread when `all` is set).
 *
 * This is the audit script's whole read path, shared with the repair script so a repair re-derives the candidate list from live Slack state through the exact code that produced the audited list, rather than acting on a copied export. It only reads: the ticket table, channel histories, and thread replies. Threads are read paced, with ratelimit/transient retries, because an unpaced sweep exhausts Slack's burst allowance partway through.
 */
export async function runTicketReminderAudit(input: {
	all: boolean
	helpChannel: string
	ticketsChannel: string
}): Promise<TicketReminderAuditRun> {
	const fromMs = Date.parse(CLOBBERED_REMINDER_WINDOW_FROM)
	const toMs = Date.parse(CLOBBERED_REMINDER_WINDOW_TO)
	const inWindow = (helpTs: string): boolean => input.all || isInAuditWindow(helpTs, fromMs, toMs)

	const botUserId = await getBotUserId()
	if (!botUserId) console.warn("could not resolve the bot user id; falling back to bot_id when identifying bot replies")

	const dbRows = await db.orm.public.HelpTicket.select("authorSlackId", "helpChannel", "helpTs", "resolvedAt").all()
	const dbByKey = new Map(dbRows.map(row => [`${row.helpChannel}:${row.helpTs}`, row]))

	const { exhausted: helpExhausted, messages: helpMessages } = await withSlackRetry("help channel history", () =>
		listChannelHistory(input.helpChannel),
	)
	// The tickets channel is private, so reading it needs `groups:history` on top of the public-channel scopes. Without it the audit still runs, but with no mirror evidence: candidates resting on a queued mirror alone drop to needs-review instead of being guessed at.
	let ticketMessages: SlackHistoryMessage[] = []
	let ticketsExhausted = true
	try {
		const ticketsHistory = await withSlackRetry("tickets channel history", () =>
			listChannelHistory(input.ticketsChannel),
		)
		ticketMessages = ticketsHistory.messages
		ticketsExhausted = ticketsHistory.exhausted
	} catch (err) {
		console.warn(
			`could not read the tickets channel history (${describeError(err)}); continuing without mirror evidence. Re-import slack-app-manifest.yml and reinstall the app to grant groups:history`,
		)
		ticketsExhausted = false
	}

	// The universe is the union of ticket-opening questions in the help channel and ticket rows, because September tickets predate the table and only a backfill would have caught them up.
	const universe = new Set<string>()
	for (const message of helpMessages.filter(isTicketOpeningMessage)) if (inWindow(message.ts)) universe.add(message.ts)
	for (const row of dbRows) if (row.helpChannel === input.helpChannel && inWindow(row.helpTs)) universe.add(row.helpTs)
	const helpTss = [...universe].toSorted((a, b) => Number(a) - Number(b))

	const audits: TicketThreadAudit[] = []
	const failures: { error: string; helpTs: string }[] = []
	for (const helpTs of helpTss)
		try {
			const replies = await withSlackRetry(`thread ${helpTs}`, () => getThreadReplies(input.helpChannel, helpTs))
			const audit = classifyTicketThread({
				botUserId,
				dbTicket: dbByKey.get(`${input.helpChannel}:${helpTs}`) ?? null,
				helpChannel: input.helpChannel,
				mirror: findTicketMirror(ticketMessages, helpTs),
				replies,
			})
			// A thread whose parent read back empty still belongs to a known question; keep its ts for the report.
			audits.push(audit.helpTs === null ? { ...audit, helpTs } : audit)
			// Pace the thread reads under Slack's per-method rate limit; the retry above handles the bursts pacing misses.
			await delay(800)
		} catch (err) {
			failures.push({ error: describeError(err), helpTs })
			console.error(`thread ${helpTs}: read failed (${describeError(err)})`)
		}

	return { audits, failures, helpExhausted, threadCount: helpTss.length, ticketsExhausted }
}
