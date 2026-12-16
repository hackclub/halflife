import { z } from "zod"
import { describeError } from "../src/lib/errors"
import { getPermalink, getThreadReplies, type SlackBlock, updateMessage } from "../src/lib/site/slack"
import type { TicketThreadAudit } from "../src/lib/site/ticket-reminder-audit"
import {
	type ActionTicketRef,
	ActionTicketRefSchema,
	carriesResolveActions,
	closedAck,
	deleteTicketMessage,
	HELP_THREAD_REMINDERS,
	helpedAck,
	REOPEN_ACTIONS_BLOCK_ID,
	RESOLVED_CONTEXT_BLOCK_ID,
	resolveBlocks,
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
 * With `--resolved` the pass instead targets threads that classify as clobbered-resolved or stale-resolved: their reminder is restored to the resolved state it would have reached (resolved ack, helped-by note, reopen button) naming whoever their mirror or their separate ack says resolved them, the lingering edited mirror (when one remains) is deleted as every resolution path since 2026-10-02 has done, and the now-duplicate separate ack is deleted too. Threads whose resolver cannot be read off either are skipped, never guessed.
 *
 * With `--needs-review` the pass targets threads that classify as needs-review (denial in place of the reminder, mirror gone, nobody recorded as closer): the same resolved restore, but generic. The ack names nobody and the note credits the team, because the mirror's absence is itself the evidence: the reminder only exists if its mirror posted, and a mirror that no longer exists in that era was deleted by a resolution. The reopen button rides along, so a wrong call is reversible by either side.
 *
 * Dry-run by default: it prints the planned edits and writes nothing. Pass `--write` to apply them. `--all` widens the audit window like the audit script.
 *
 * Run with `bun --conditions=react-server scripts/repair-clobbered-ticket-reminders.ts --write`.
 */
interface PlannedRepair {
	ackTs: string | null
	audit: TicketThreadAudit
	helpTs: string
	ref: TicketRef & { ticketsChannel: string; ticketsTs?: string }
	reminderTs: string
	resolverId: string | null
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

/** Edit one reminder to the given text and blocks, waiting out ratelimited answers (which arrive as an envelope, not a throw). */
async function updateReminder(
	helpChannel: string,
	reminderTs: string,
	text: string,
	blocks: SlackBlock[],
): Promise<Awaited<ReturnType<typeof updateMessage>>> {
	for (let attempt = 0; ; attempt++) {
		const result = await withSlackRetry(`repair ${reminderTs}`, () =>
			updateMessage(helpChannel, reminderTs, text, blocks),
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
	const needsReviewMode = process.argv.includes("--needs-review")
	const resolvedMode = needsReviewMode || process.argv.includes("--resolved")
	const run = await runTicketReminderAudit({ all: process.argv.includes("--all"), helpChannel, ticketsChannel })
	const candidates = run.audits.filter(audit =>
		needsReviewMode
			? audit.category === "needs-review"
			: resolvedMode
				? audit.category === "clobbered-resolved" || audit.category === "stale-resolved"
				: audit.category === "candidate",
	)

	const modeLabel = needsReviewMode ? " (restore needs-review, generic)" : resolvedMode ? " (restore resolved)" : ""
	console.log(
		`${write ? "WRITE" : "DRY RUN"}${modeLabel}: audited ${run.threadCount} threads, ${candidates.length} candidate(s)`,
	)
	const counts: { [_: string]: number } = {}
	for (const audit of run.audits) counts[audit.category] = (counts[audit.category] ?? 0) + 1
	for (const [category, count] of Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b)))
		console.log(`  ${category}: ${count}`)

	const planned: PlannedRepair[] = []
	const skipped: { helpTs: string; reason: string }[] = []
	for (const audit of candidates) {
		const { ackResolvedBy, ackTs, authorId, helpTs, mirrorResolvedBy, mirrorTs, reminderTs } = audit
		const resolverId = mirrorResolvedBy ?? ackResolvedBy
		if (
			!helpTs
			|| !reminderTs
			|| !authorId
			|| (!resolvedMode && !mirrorTs)
			|| (resolvedMode && !needsReviewMode && !resolverId)
		) {
			skipped.push({
				helpTs: helpTs ?? "?",
				reason: "candidate is missing its reminder, author, resolver, or mirror coordinates",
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
			ticketsTs: mirrorTs ?? undefined,
		}
		planned.push({ ackTs, audit, helpTs, ref, reminderTs, resolverId })
		const opened = new Date(Number(helpTs) * 1000).toISOString().slice(0, 10)
		const resolver = resolvedMode ? ` resolvedBy=${resolverId ?? "generic (Half Life team)"}` : ""
		const ack = resolvedMode && ackTs ? ` ackTs=${ackTs}` : ""
		console.log(
			`  ${opened} helpTs=${helpTs} author=${ref.authorId}${resolver} reminderTs=${reminderTs} mirrorTs=${ref.ticketsTs ?? "none"}${ack} permalink=${permalink ?? "?"}`,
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
	const mirrorFailures: string[] = []
	const ackFailures: string[] = []
	for (const plan of planned) {
		const { ackTs, helpTs, ref, reminderTs, resolverId } = plan
		if (resolvedMode && !needsReviewMode && !resolverId) {
			failed.push({ error: "missing resolver", helpTs })
			console.error(`repair helpTs=${helpTs} failed (missing resolver)`)
			continue
		}
		const text = resolvedMode ? (resolverId ? helpedAck(resolverId) : closedAck()) : HELP_THREAD_REMINDERS
		const blocks = resolvedMode
			? resolveBlocks(threadReminderBlocks(ref), resolverId, undefined, ref)
			: threadReminderBlocks(ref)
		try {
			const result = await updateReminder(helpChannel, reminderTs, text, blocks)
			if (result.ok) {
				written.push(plan)
				console.log(`repaired helpTs=${helpTs} (reminder ${reminderTs})`)
				if (resolvedMode && ref.ticketsTs && !(await deleteTicketMessage(ticketsChannel, ref.ticketsTs))) {
					mirrorFailures.push(helpTs)
					console.error(`repair helpTs=${helpTs}: thread restored but its mirror could not be deleted`)
				}
				// The separate ack has done its job (it is the evidence for this restore); removing it leaves the rebuilt resolved reminder as the only record, like every resolution since the in-place edit landed.
				if (resolvedMode && ackTs && !(await deleteTicketMessage(helpChannel, ackTs))) {
					ackFailures.push(helpTs)
					console.error(`repair helpTs=${helpTs}: thread restored but its duplicate ack could not be deleted`)
				}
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
			const hasBlock = (blockId: string): boolean =>
				reminder?.blocks?.some(block => block.block_id === blockId) ?? false
			const actions = reminder?.blocks?.find(
				block => block.block_id === (resolvedMode ? REOPEN_ACTIONS_BLOCK_ID : SELF_RESOLVE_ACTIONS_BLOCK_ID),
			)
			const refs = buttonRefs(actions)
			const refsMatch = refs.every(
				buttonRef =>
					buttonRef.authorId === ref.authorId
					&& buttonRef.helpChannel === ref.helpChannel
					&& buttonRef.helpTs === ref.helpTs
					&& buttonRef.ticketsChannel === ref.ticketsChannel
					&& buttonRef.ticketsTs === ref.ticketsTs,
			)
			const restored = resolvedMode
				? reminder !== undefined
					&& carriesResolveActions(reminder.blocks)
					&& hasBlock(REOPEN_ACTIONS_BLOCK_ID)
					&& !hasBlock(SELF_RESOLVE_ACTIONS_BLOCK_ID)
					&& hasBlock(RESOLVED_CONTEXT_BLOCK_ID)
					&& refs.length === 1
					&& refsMatch
				: reminder !== undefined && carriesResolveActions(reminder.blocks) && refs.length === 2 && refsMatch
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
		`\nRepair pass complete: ${written.length} written, ${verified} verified, ${failed.length} failed, ${skipped.length} skipped, ${unverified.length} unverified${resolvedMode ? `, ${mirrorFailures.length} mirror delete(s) failed, ${ackFailures.length} ack delete(s) failed` : ""}`,
	)
	if (incomplete || failed.length > 0 || unverified.length > 0 || mirrorFailures.length > 0 || ackFailures.length > 0) {
		console.warn(
			"The repair pass was incomplete; see the failures above. Re-running is safe: repaired threads no longer classify as candidates",
		)
		process.exitCode = 1
	}
}

await runBackfill(main)
