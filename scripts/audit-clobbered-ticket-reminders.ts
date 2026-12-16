import { getPermalink } from "../src/lib/site/slack"
import {
	CLOBBERED_REMINDER_WINDOW_FROM,
	CLOBBERED_REMINDER_WINDOW_TO,
	type TicketThreadAudit,
} from "../src/lib/site/ticket-reminder-audit"
import { runBackfill } from "./lib/airtable-backfill"
import { runTicketReminderAudit } from "./lib/ticket-reminder-audit-run"

/**
 * List help threads whose bot reminder was clobbered by a pre-fix ephemeral denial, without changing anything.
 *
 * Between the self-resolve button landing (2026-09-09) and the `replace_original: false` fix (2026-10-05), a denial sent through `response_url` replaced the reminder message instead of appearing beside it, taking the resolution buttons with it. This audit reads every thread in that window (or every thread with `--all`), classifies its reminder, and prints the candidates a repair pass would restore buttons on. It only reads: channel history, thread replies, permalinks, and the ticket table. Nothing is posted, edited, or written.
 *
 * Run with `bun --conditions=react-server scripts/audit-clobbered-ticket-reminders.ts` (see the `slack:audit-clobbered-reminders` package script).
 */
async function main(): Promise<void> {
	const helpChannel = process.env.SLACK_HELP_CHANNEL_ID
	const ticketsChannel = process.env.SLACK_TICKETS_CHANNEL_ID
	if (!helpChannel || !ticketsChannel)
		throw new Error("SLACK_HELP_CHANNEL_ID and SLACK_TICKETS_CHANNEL_ID must both be set")

	const auditAll = process.argv.includes("--all")
	const run = await runTicketReminderAudit({ all: auditAll, helpChannel, ticketsChannel })
	const { audits, failures } = run

	console.log(
		auditAll
			? `Auditing every help ticket thread (${run.threadCount} threads)`
			: `Auditing help ticket threads opened ${CLOBBERED_REMINDER_WINDOW_FROM} to ${CLOBBERED_REMINDER_WINDOW_TO} (${run.threadCount} threads)`,
	)

	// Permalinks are only needed for the threads a human will look at, so they are fetched for those alone.
	const permalinks = new Map<string, string | null>()
	for (const audit of audits)
		if (
			audit.helpTs
			&& (audit.category === "candidate"
				|| audit.category === "needs-review"
				|| audit.category === "clobbered-resolved"
				|| audit.category === "stale-resolved")
		)
			permalinks.set(audit.helpTs, await getPermalink(helpChannel, audit.helpTs).catch(() => null))

	const formatAudit = (audit: TicketThreadAudit): string => {
		const opened = audit.helpTs ? new Date(Number(audit.helpTs) * 1000).toISOString().slice(0, 10) : "?"
		const dbState = audit.dbPresent ? (audit.dbResolved ? "resolved" : "open") : "no-row"
		const mirror = audit.mirrorTs ? `${audit.mirrorTs} (${audit.mirrorState ?? "unknown"})` : "none"
		const reactions = [audit.parentPending ? "pending" : null, audit.parentResolved ? "resolved-reaction" : null]
			.filter(Boolean)
			.join(",")
		const ack = audit.ackTs ? ` ack=${audit.ackTs} ackBy=${audit.ackResolvedBy ?? "?"}` : ""
		const text = audit.reminderText ? ` text="${audit.reminderText.slice(0, 90)}"` : ""
		const permalink = audit.helpTs ? permalinks.get(audit.helpTs) : null
		return `${opened} helpTs=${audit.helpTs} author=${audit.authorId ?? "?"} reminderTs=${audit.reminderTs ?? "-"} db=${dbState} mirror=${mirror} reactions=${reactions || "none"}${ack}${text} permalink=${permalink ?? "?"}; ${audit.reasons.join("; ")}`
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
	printSection(
		"STALE-RESOLVED - separate ack resolved it, reminder buttons still live",
		audits.filter(audit => audit.category === "stale-resolved"),
	)

	const counts: { [_: string]: number } = {}
	for (const audit of audits) counts[audit.category] = (counts[audit.category] ?? 0) + 1
	console.log("\nSummary:")
	for (const [category, count] of Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b)))
		console.log(`  ${category}: ${count}`)
	if (failures.length > 0) console.log(`  read-failed: ${failures.length}`)

	if (!run.helpExhausted || !run.ticketsExhausted) {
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
