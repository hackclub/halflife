import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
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

/** How long a journaled audit snapshot may be resumed from. Past this a fresh run starts, so manual message fixes made between runs are never masked by a stale journal. */
const JOURNAL_TTL_MS = 24 * 60 * 60 * 1000

type TicketAuditJournalEntry =
	| { audit: TicketThreadAudit; helpTs: string; kind: "audit" }
	| { error: string; helpTs: string; kind: "failure" }
	| { createdAt: number; kind: "meta"; version: 1 }

/** Whether a parsed journal line is really a journal entry, so a torn or foreign line in the file is skipped rather than trusted. */
function isJournalEntry(value: unknown): value is TicketAuditJournalEntry {
	if (typeof value !== "object" || value === null || !("kind" in value)) return false
	if (value.kind === "meta")
		return "createdAt" in value && typeof value.createdAt === "number" && "version" in value && value.version === 1
	if (value.kind === "audit")
		return (
			"helpTs" in value
			&& typeof value.helpTs === "string"
			&& "audit" in value
			&& typeof value.audit === "object"
			&& value.audit !== null
		)
	if (value.kind === "failure")
		return "helpTs" in value && typeof value.helpTs === "string" && "error" in value && typeof value.error === "string"
	return false
}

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
 *
 * Two opt-ins exist for long read-only snapshot runs (the checklist generator), and neither is used by the audit or repair scripts: `concurrency` reads several threads at once behind a shared start-slot limiter (the per-method rate limit still caps sustained throughput; concurrency only stops fetch latency idling the sweep), and `journalPath` appends every classified thread to a JSONL journal as it completes, so an interrupted run resumes where it stopped instead of losing the whole sweep. A journal is only resumed within `JOURNAL_TTL_MS` of its first entry and only for threads still in the universe; failed threads are never skipped on resume, they are retried. Repair must never pass a journal: its classifications would be a stale snapshot, not live state.
 */
export async function runTicketReminderAudit(input: {
	all: boolean
	concurrency?: number
	helpChannel: string
	journalPath?: string
	minIntervalMs?: number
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

	const concurrency = Math.max(1, Math.floor(input.concurrency ?? 1))
	const minIntervalMs = input.minIntervalMs ?? 700
	const auditsByHelpTs = new Map<string, TicketThreadAudit>()
	const failuresByHelpTs = new Map<string, string>()

	const appendJournal = (entry: TicketAuditJournalEntry): void => {
		if (input.journalPath) appendFileSync(input.journalPath, `${JSON.stringify(entry)}\n`)
	}

	if (input.journalPath) {
		mkdirSync(dirname(input.journalPath), { recursive: true })
		let resumed = false
		if (existsSync(input.journalPath)) {
			const lines = readFileSync(input.journalPath, "utf8").split("\n")
			for (const line of lines) {
				if (!line) continue
				let parsed: unknown
				try {
					parsed = JSON.parse(line)
				} catch {
					// A torn final line from a kill mid-append: skip it; that thread is simply re-read.
					continue
				}
				if (!isJournalEntry(parsed)) continue
				const entry = parsed
				if (entry.kind === "meta") {
					if (Date.now() - entry.createdAt > JOURNAL_TTL_MS) break
					resumed = true
					continue
				}
				if (!resumed || !universe.has(entry.helpTs)) continue
				if (entry.kind === "audit") {
					auditsByHelpTs.set(entry.helpTs, entry.audit)
					failuresByHelpTs.delete(entry.helpTs)
				} else failuresByHelpTs.set(entry.helpTs, entry.error)
			}
		}
		if (resumed) console.log(`audit journal: resuming with ${auditsByHelpTs.size} thread(s) already classified`)
		else {
			const meta: TicketAuditJournalEntry = { createdAt: Date.now(), kind: "meta", version: 1 }
			writeFileSync(input.journalPath, `${JSON.stringify(meta)}\n`)
			auditsByHelpTs.clear()
			failuresByHelpTs.clear()
		}
	}

	// Shared start-slots for concurrent reads: every attempt (retries included, since the limiter sits inside the retried function) waits for its slot, so the sweep's start rate stays at the limiter's rate however many workers are fetching. Slots are reserved synchronously before any await, so workers cannot bunch up.
	let nextSlot = 0
	const acquireSlot = async (): Promise<void> => {
		const now = Date.now()
		const start = Math.max(now, nextSlot)
		nextSlot = start + minIntervalMs
		if (start > now) await delay(start - now)
	}

	const pending = helpTss.filter(helpTs => !auditsByHelpTs.has(helpTs))
	let completed = helpTss.length - pending.length
	const auditOne = async (helpTs: string): Promise<void> => {
		const replies = await withSlackRetry(`thread ${helpTs}`, async () => {
			if (concurrency > 1) await acquireSlot()
			return getThreadReplies(input.helpChannel, helpTs)
		})
		const audit = classifyTicketThread({
			botUserId,
			dbTicket: dbByKey.get(`${input.helpChannel}:${helpTs}`) ?? null,
			helpChannel: input.helpChannel,
			mirror: findTicketMirror(ticketMessages, helpTs),
			replies,
		})
		// A thread whose parent read back empty still belongs to a known question; keep its ts for the report.
		const settled = audit.helpTs === null ? { ...audit, helpTs } : audit
		auditsByHelpTs.set(helpTs, settled)
		failuresByHelpTs.delete(helpTs)
		appendJournal({ audit: settled, helpTs, kind: "audit" })
	}

	let cursor = 0
	const worker = async (): Promise<void> => {
		while (true) {
			const index = cursor++
			const helpTs = pending[index]
			if (helpTs === undefined) return
			try {
				await auditOne(helpTs)
				// Pace the sequential reads under Slack's per-method rate limit; the retry above handles the bursts pacing misses. Concurrent runs pace through the shared slots instead.
				if (concurrency === 1) await delay(800)
			} catch (err) {
				const error = describeError(err)
				failuresByHelpTs.set(helpTs, error)
				appendJournal({ error, helpTs, kind: "failure" })
				console.error(`thread ${helpTs}: read failed (${error})`)
			}
			completed++
			if (input.journalPath && (completed % 100 === 0 || completed === helpTss.length))
				console.log(`audit progress: ${completed}/${helpTss.length} threads classified`)
		}
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()))

	const audits = helpTss.flatMap(helpTs => {
		const audit = auditsByHelpTs.get(helpTs)
		return audit ? [audit] : []
	})
	const failures = helpTss.flatMap(helpTs => {
		const error = failuresByHelpTs.get(helpTs)
		return error ? [{ error, helpTs }] : []
	})

	return { audits, failures, helpExhausted, threadCount: helpTss.length, ticketsExhausted }
}
