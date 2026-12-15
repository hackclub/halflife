import { describeError } from "../src/lib/errors"
import db from "../src/lib/prisma8"
import {
	getBotUserId,
	getPermalink,
	getThreadReplies,
	listChannelHistory,
	type SlackHistoryMessage,
} from "../src/lib/site/slack"
import {
	CLOBBERED_REMINDER_WINDOW_FROM,
	CLOBBERED_REMINDER_WINDOW_TO,
	classifyTicketThread,
	findTicketMirror,
	isInAuditWindow,
	type TicketThreadAudit,
} from "../src/lib/site/ticket-reminder-audit"
import { isTicketOpeningMessage } from "../src/lib/site/ticket-store"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * List help threads whose bot reminder was clobbered by a pre-fix ephemeral denial, without changing anything.
 *
 * Between the self-resolve button landing (2026-09-09) and the `replace_original: false` fix (2026-10-05), a denial sent through `response_url` replaced the reminder message instead of appearing beside it, taking the resolution buttons with it. This audit reads every thread in that window (or every thread with `--all`), classifies its reminder, and prints the candidates a repair pass would restore buttons on. It only reads: channel history, thread replies, permalinks, and the ticket table. Nothing is posted, edited, or written.
 *
 * Run with `bun --conditions=react-server scripts/audit-clobbered-ticket-reminders.ts` (see the `slack:audit-clobbered-reminders` package script).
 */
const delay = (ms: number): Promise<void> => Bun.sleep(ms)

/**
 * Run a Slack read, waiting out `ratelimited` answers and transient network failures instead of failing the thread.
 *
 * The audit reads hundreds of threads back to back, which exhausts Slack's burst allowance partway through; without this the tail of the window reads back as hundreds of failures. A DNS or timeout blip mid-sweep fails the same way, so those retry too. Slack's requested wait rides in the error detail (see `withRetryAfter` in the Slack client); absent that, back off exponentially.
 */
async function withSlackRetry<T>(label: string, run: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++)
		try {
			return await run()
		} catch (err) {
			const message = describeError(err)
			const transient =
				message.includes("EAI_AGAIN")
				|| message.includes("ENOTFOUND")
				|| message.includes("timed out")
				|| message.includes("fetch failed")
			if ((!message.includes("ratelimited") && !transient) || attempt >= 8) throw err
			const retryAfter = /retry after (\d+)s/.exec(message)?.[1]
			const waitMs = retryAfter ? Number(retryAfter) * 1000 : Math.min((transient ? 2000 : 5000) * 2 ** attempt, 60_000)
			console.warn(`${label} failed (${message}); waiting ${Math.round(waitMs / 1000)}s (attempt ${attempt + 1})`)
			await delay(waitMs)
		}
}

async function main(): Promise<void> {
	const helpChannel = process.env.SLACK_HELP_CHANNEL_ID
	const ticketsChannel = process.env.SLACK_TICKETS_CHANNEL_ID
	if (!helpChannel || !ticketsChannel)
		throw new Error("SLACK_HELP_CHANNEL_ID and SLACK_TICKETS_CHANNEL_ID must both be set")

	const auditAll = process.argv.includes("--all")
	const fromMs = Date.parse(CLOBBERED_REMINDER_WINDOW_FROM)
	const toMs = Date.parse(CLOBBERED_REMINDER_WINDOW_TO)
	const inWindow = (helpTs: string): boolean => auditAll || isInAuditWindow(helpTs, fromMs, toMs)

	const botUserId = await getBotUserId()
	if (!botUserId) console.warn("could not resolve the bot user id; falling back to bot_id when identifying bot replies")

	const dbRows = await db.orm.public.HelpTicket.select("authorSlackId", "helpChannel", "helpTs", "resolvedAt").all()
	const dbByKey = new Map(dbRows.map(row => [`${row.helpChannel}:${row.helpTs}`, row]))

	const { exhausted: helpExhausted, messages: helpMessages } = await withSlackRetry("help channel history", () =>
		listChannelHistory(helpChannel),
	)
	// The tickets channel is private, so reading it needs `groups:history` on top of the public-channel scopes. Without it the audit still runs, but with no mirror evidence: candidates resting on a queued mirror alone drop to needs-review instead of being guessed at.
	let ticketMessages: SlackHistoryMessage[] = []
	let ticketsExhausted = true
	try {
		const ticketsHistory = await withSlackRetry("tickets channel history", () => listChannelHistory(ticketsChannel))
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
	for (const row of dbRows) if (row.helpChannel === helpChannel && inWindow(row.helpTs)) universe.add(row.helpTs)
	const helpTss = [...universe].toSorted((a, b) => Number(a) - Number(b))

	console.log(
		auditAll
			? `Auditing every help ticket thread (${helpTss.length} threads)`
			: `Auditing help ticket threads opened ${CLOBBERED_REMINDER_WINDOW_FROM} to ${CLOBBERED_REMINDER_WINDOW_TO} (${helpTss.length} threads)`,
	)

	const audits: TicketThreadAudit[] = []
	const failures: { error: string; helpTs: string }[] = []
	for (const helpTs of helpTss)
		try {
			const replies = await withSlackRetry(`thread ${helpTs}`, () => getThreadReplies(helpChannel, helpTs))
			const audit = classifyTicketThread({
				botUserId,
				dbTicket: dbByKey.get(`${helpChannel}:${helpTs}`) ?? null,
				helpChannel,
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

	// Permalinks are only needed for the threads a human will look at, so they are fetched for those alone.
	const permalinks = new Map<string, string | null>()
	for (const audit of audits)
		if (
			audit.helpTs
			&& (audit.category === "candidate"
				|| audit.category === "needs-review"
				|| audit.category === "clobbered-resolved")
		)
			permalinks.set(audit.helpTs, await getPermalink(helpChannel, audit.helpTs).catch(() => null))

	const formatAudit = (audit: TicketThreadAudit): string => {
		const opened = audit.helpTs ? new Date(Number(audit.helpTs) * 1000).toISOString().slice(0, 10) : "?"
		const dbState = audit.dbPresent ? (audit.dbResolved ? "resolved" : "open") : "no-row"
		const mirror = audit.mirrorTs ? `${audit.mirrorTs} (${audit.mirrorState ?? "unknown"})` : "none"
		const reactions = [audit.parentPending ? "pending" : null, audit.parentResolved ? "resolved-reaction" : null]
			.filter(Boolean)
			.join(",")
		const text = audit.reminderText ? ` text="${audit.reminderText.slice(0, 90)}"` : ""
		const permalink = audit.helpTs ? permalinks.get(audit.helpTs) : null
		return `${opened} helpTs=${audit.helpTs} author=${audit.authorId ?? "?"} reminderTs=${audit.reminderTs ?? "-"} db=${dbState} mirror=${mirror} reactions=${reactions || "none"}${text} permalink=${permalink ?? "?"}; ${audit.reasons.join("; ")}`
	}

	const printSection = (title: string, section: TicketThreadAudit[]): void => {
		console.log(`\n${title} (${section.length}):`)
		for (const audit of section) console.log(`  ${formatAudit(audit)}`)
	}

	printSection(
		"CANDIDATES - clobbered reminder, ticket still open",
		audits.filter(audit => audit.category === "candidate"),
	)
	printSection(
		"NEEDS REVIEW - clobbered or unrecognized, evidence conflicts or is missing",
		audits.filter(audit => audit.category === "needs-review" || audit.category === "unrecognized-bot-message"),
	)
	printSection(
		"CLOBBERED BUT ALREADY RESOLVED - no repair needed",
		audits.filter(audit => audit.category === "clobbered-resolved"),
	)

	const counts: { [_: string]: number } = {}
	for (const audit of audits) counts[audit.category] = (counts[audit.category] ?? 0) + 1
	console.log("\nSummary:")
	for (const [category, count] of Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b)))
		console.log(`  ${category}: ${count}`)
	if (failures.length > 0) console.log(`  read-failed: ${failures.length}`)

	if (!helpExhausted || !ticketsExhausted) {
		console.warn("A channel history walk was cut short, so the audit may be incomplete; run it again to continue")
		process.exitCode = 1
	}
	if (failures.length > 0) {
		console.warn(`${failures.length} thread(s) could not be read; the candidate list above is incomplete`)
		process.exitCode = 1
	}
	console.log("\nRead-only audit: nothing was written to Slack or the database.")
}

await runBackfill(main)
