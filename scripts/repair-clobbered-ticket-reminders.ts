import { z } from "zod"
import { describeError } from "../src/lib/errors"
import { getPermalink, getThreadReplies, type SlackBlock, updateMessage } from "../src/lib/site/slack"
import type { TicketThreadAudit } from "../src/lib/site/ticket-reminder-audit"
import {
	type ActionTicketRef,
	ActionTicketRefSchema,
	carriesResolveActions,
	HELP_THREAD_REMINDERS,
	SELF_RESOLVE_ACTIONS_BLOCK_ID,
	type TicketRef,
	threadReminderBlocks,
} from "../src/lib/site/tickets"
import { runBackfill } from "./lib/airtable-backfill"
import { delay, withSlackRetry } from "./lib/slack-retry"
import { runTicketReminderAudit } from "./lib/ticket-reminder-audit-run"

/**
 * Restore the resolution buttons on help threads whose bot reminder was clobbered by a pre-fix ephemeral denial.
 *
 * The candidate list is re-derived live through the audit runner, never from a saved export, so a repair only ever touches threads that still classify as candidates at run time: denial text in place of the reminder, plus positive evidence the ticket is still open (a queued mirror or a pending reaction). Each one is edited in place back to a fresh reminder (same blocks ticket creation posts) with its mirror coordinates restored, then re-read and verified. Re-running after a successful pass finds no candidates and writes nothing.
 *
 * Dry-run by default: it prints the planned edits and writes nothing. Pass `--write` to apply them. `--all` widens the audit window like the audit script.
 *
 * Run with `bun --conditions=react-server scripts/repair-clobbered-ticket-reminders.ts --write`.
 */
interface PlannedRepair {
	audit: TicketThreadAudit
	helpTs: string
	ref: TicketRef & { ticketsChannel: string; ticketsTs: string }
	reminderTs: string
}

/** The button refs carried on a reminder's actions block, parsed rather than trusted. */
function buttonRefs(block: SlackBlock | undefined): ActionTicketRef[] {
	if (!block) return []
	const elements = z.object({ elements: z.array(z.object({ value: z.string().optional() })) }).safeParse(block)
	if (!elements.success) return []
	const refs: ActionTicketRef[] = []
	for (const element of elements.data.elements) {
		if (!element.value) continue
		try {
			const parsed = ActionTicketRefSchema.safeParse(JSON.parse(element.value))
			if (parsed.success) refs.push(parsed.data)
		} catch {
			// A malformed button value verifies as no refs, which fails the check below.
		}
	}
	return refs
}

/** Edit one reminder back to its open state, waiting out ratelimited answers (which arrive as an envelope, not a throw). */
async function updateReminder(
	helpChannel: string,
	reminderTs: string,
	blocks: SlackBlock[],
): Promise<Awaited<ReturnType<typeof updateMessage>>> {
	for (let attempt = 0; ; attempt++) {
		const result = await withSlackRetry(`repair ${reminderTs}`, () =>
			updateMessage(helpChannel, reminderTs, HELP_THREAD_REMINDERS, blocks),
		)
		if (result.ok || result.error !== "ratelimited" || attempt >= 8) return result
		await delay(Math.min(10_000 * 2 ** attempt, 60_000))
	}
}

async function main(): Promise<void> {
	const helpChannel = process.env.SLACK_HELP_CHANNEL_ID
	const ticketsChannel = process.env.SLACK_TICKETS_CHANNEL_ID
	if (!helpChannel || !ticketsChannel)
		throw new Error("SLACK_HELP_CHANNEL_ID and SLACK_TICKETS_CHANNEL_ID must both be set")

	const write = process.argv.includes("--write")
	const run = await runTicketReminderAudit({ all: process.argv.includes("--all"), helpChannel, ticketsChannel })
	const candidates = run.audits.filter(audit => audit.category === "candidate")

	console.log(`${write ? "WRITE" : "DRY RUN"}: audited ${run.threadCount} threads, ${candidates.length} candidate(s)`)
	const counts: { [_: string]: number } = {}
	for (const audit of run.audits) counts[audit.category] = (counts[audit.category] ?? 0) + 1
	for (const [category, count] of Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b)))
		console.log(`  ${category}: ${count}`)

	const planned: PlannedRepair[] = []
	const skipped: { helpTs: string; reason: string }[] = []
	for (const audit of candidates) {
		const { authorId, helpTs, mirrorTs, reminderTs } = audit
		if (!helpTs || !reminderTs || !authorId || !mirrorTs) {
			skipped.push({
				helpTs: helpTs ?? "?",
				reason: "candidate is missing its reminder, author, or mirror coordinates",
			})
			continue
		}
		const permalink = await withSlackRetry(`permalink ${helpTs}`, () => getPermalink(helpChannel, helpTs)).catch(
			() => null,
		)
		const ref = {
			authorId,
			helpChannel,
			helpTs,
			permalink,
			ticketsChannel,
			ticketsTs: mirrorTs,
		}
		planned.push({ audit, helpTs, ref, reminderTs })
		const opened = new Date(Number(helpTs) * 1000).toISOString().slice(0, 10)
		console.log(
			`  ${opened} helpTs=${helpTs} author=${ref.authorId} reminderTs=${reminderTs} mirrorTs=${ref.ticketsTs} permalink=${permalink ?? "?"}`,
		)
		await delay(250)
	}
	for (const skip of skipped)
		console.log(
			`  SKIPPED helpTs=${skip.helpTs}: ${skip.reason}; keeping it out of the repair pass rather than guessing`,
		)

	const incomplete = run.failures.length > 0 || !run.helpExhausted || !run.ticketsExhausted || skipped.length > 0

	if (!write) {
		console.log(`\nDry run: nothing was written. ${planned.length} edit(s) planned; re-run with --write to apply them.`)
		if (incomplete) {
			console.warn(
				"The audit behind this plan was incomplete (unread threads, a cut-short history, or skipped candidates)",
			)
			process.exitCode = 1
		}
		return
	}

	const written: PlannedRepair[] = []
	const failed: { error: string; helpTs: string }[] = []
	for (const plan of planned) {
		const { helpTs, ref, reminderTs } = plan
		try {
			const result = await updateReminder(helpChannel, reminderTs, threadReminderBlocks(ref))
			if (result.ok) {
				written.push(plan)
				console.log(`repaired helpTs=${helpTs} (reminder ${reminderTs})`)
			} else {
				failed.push({ error: result.error ?? "unknown error", helpTs })
				console.error(`repair helpTs=${helpTs} failed (${result.error ?? "unknown error"})`)
			}
		} catch (err) {
			failed.push({ error: describeError(err), helpTs })
			console.error(`repair helpTs=${helpTs} failed (${describeError(err)})`)
		}
		await delay(800)
	}

	let verified = 0
	const unverified: string[] = []
	for (const plan of written) {
		const { helpTs, ref, reminderTs } = plan
		try {
			const replies = await withSlackRetry(`verify thread ${helpTs}`, () => getThreadReplies(helpChannel, helpTs))
			const reminder = replies.find(reply => reply.ts === reminderTs)
			const actions = reminder?.blocks?.find(block => block.block_id === SELF_RESOLVE_ACTIONS_BLOCK_ID)
			const refs = buttonRefs(actions)
			const restored =
				reminder !== undefined
				&& carriesResolveActions(reminder.blocks)
				&& refs.length === 2
				&& refs.every(
					buttonRef =>
						buttonRef.authorId === ref.authorId
						&& buttonRef.helpChannel === ref.helpChannel
						&& buttonRef.helpTs === ref.helpTs
						&& buttonRef.ticketsChannel === ref.ticketsChannel
						&& buttonRef.ticketsTs === ref.ticketsTs,
				)
			if (restored) verified++
			else {
				unverified.push(helpTs)
				console.error(`verify helpTs=${helpTs} failed: buttons not restored as planned`)
			}
		} catch (err) {
			unverified.push(helpTs)
			console.error(`verify helpTs=${helpTs} failed (${describeError(err)})`)
		}
		await delay(800)
	}

	console.log(
		`\nRepair pass complete: ${written.length} written, ${verified} verified, ${failed.length} failed, ${skipped.length} skipped, ${unverified.length} unverified`,
	)
	if (incomplete || failed.length > 0 || unverified.length > 0) {
		console.warn(
			"The repair pass was incomplete; see the failures above. Re-running is safe: repaired threads no longer classify as candidates",
		)
		process.exitCode = 1
	}
}

await runBackfill(main)
