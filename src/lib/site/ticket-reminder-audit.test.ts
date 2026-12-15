import { describe, expect, test } from "bun:test"
import type { SlackThreadMessage } from "@/lib/site/slack"
import {
	CLOBBERED_REMINDER_WINDOW_FROM,
	CLOBBERED_REMINDER_WINDOW_TO,
	classifyTicketThread,
	findTicketMirror,
	isClobberedReminderText,
	isInAuditWindow,
	type TicketDbEvidence,
	type TicketMirrorEvidence,
} from "@/lib/site/ticket-reminder-audit"

const BOT = "UBOT"
const DENIAL = "Only the person who opened this ticket can mark it resolved themselves."
const slackTs = (ms: number): string => `${Math.floor(ms / 1000)}.000100`

const parent = (reactions: string[] = []): SlackThreadMessage => ({
	reactions: reactions.map(name => ({ count: 1, name, users: [BOT] })),
	text: "how do i wire this?",
	ts: "1757.0001",
	user: "UAUTHOR",
})

const botReply = (overrides: Partial<SlackThreadMessage> = {}): SlackThreadMessage => ({
	blocks: [{ block_id: "self_resolve_actions", elements: [], type: "actions" }],
	text: "reminders",
	ts: "1757.0002",
	user: BOT,
	...overrides,
})

const thread = (
	replies: SlackThreadMessage[],
	dbTicket: TicketDbEvidence | null = null,
	mirror: TicketMirrorEvidence | null = null,
) => classifyTicketThread({ botUserId: BOT, dbTicket, helpChannel: "CHELP", mirror, replies })

describe("isClobberedReminderText", () => {
	test("matches every historical denial wording, dashes and whitespace aside", () => {
		expect(isClobberedReminderText(DENIAL)).toBe(true)
		expect(
			isClobberedReminderText(
				`Only the person who asked can close it themselves — helpers can use "Mark as helped" right here in the thread.`,
			),
		).toBe(true)
		expect(
			isClobberedReminderText(
				`Only the person who asked can close it themselves – helpers can use "Mark as helped" right here in the thread.`,
			),
		).toBe(true)
		expect(isClobberedReminderText("Only the Half Life team can resolve a ticket from the thread.")).toBe(true)
		expect(isClobberedReminderText(`  ${DENIAL}\n`)).toBe(true)
	})

	test("leaves the current ephemeral denial and ordinary reminder text alone", () => {
		// The live denial is ephemeral now; its wording differs and it never replaces a message.
		expect(
			isClobberedReminderText(
				'Only the person who asked can close it themselves. Helpers can use "Mark as helped" right here in the thread.',
			),
		).toBe(false)
		expect(isClobberedReminderText("reminders")).toBe(false)
		expect(isClobberedReminderText(undefined)).toBe(false)
	})
})

describe("isInAuditWindow", () => {
	test("includes the vulnerable window and excludes what came before the button existed", () => {
		const from = Date.parse(CLOBBERED_REMINDER_WINDOW_FROM)
		const to = Date.parse(CLOBBERED_REMINDER_WINDOW_TO)
		expect(isInAuditWindow(slackTs(Date.parse("2026-09-15T00:00:00Z")), from, to)).toBe(true)
		expect(isInAuditWindow(slackTs(from - 1000), from, to)).toBe(false)
		expect(isInAuditWindow(slackTs(to), from, to)).toBe(false)
		expect(isInAuditWindow("not-a-ts", from, to)).toBe(false)
	})
})

describe("findTicketMirror", () => {
	test("matches a queued mirror by the permalink digits in its text", () => {
		const mirror = findTicketMirror(
			[
				{
					text: "New ticket from <@UAUTHOR>: https://hackclub.enterprise.slack.com/archives/CHELP/p17570001",
					ts: "1757.0010",
				},
				{
					text: "New ticket from <@UOTHER>: https://hackclub.enterprise.slack.com/archives/CHELP/p17570002",
					ts: "1757.0011",
				},
			],
			"1757.0001",
		)
		expect(mirror).toEqual({ resolvedBy: null, state: "queued", ts: "1757.0010" })
	})

	test("matches an edited-resolved mirror by the permalink in its blocks, and prefers a queued one", () => {
		const edited = {
			blocks: [
				{
					text: { text: "*Ticket* from <@UAUTHOR>: <https://x/p17570001|open the thread>", type: "mrkdwn" },
					type: "section",
				},
			],
			text: "Ticket resolved by <@UHELPER>",
			ts: "1757.0010",
		}
		expect(findTicketMirror([edited], "1757.0001")).toEqual({
			resolvedBy: "UHELPER",
			state: "resolved-edited",
			ts: "1757.0010",
		})
		expect(
			findTicketMirror(
				[edited, { text: "Reopened ticket from <@UAUTHOR>: https://x/p17570001", ts: "1757.0020" }],
				"1757.0001",
			),
		).toEqual({ resolvedBy: null, state: "queued", ts: "1757.0020" })
	})

	test("returns null when no mirror mentions the question", () => {
		expect(findTicketMirror([{ text: "unrelated", ts: "1757.0099" }], "1757.0001")).toBeNull()
	})
})

describe("classifyTicketThread", () => {
	test("reads a reminder carrying the resolution buttons as healthy-open", () => {
		const audit = thread([parent(["safari-loading"]), botReply()])
		expect(audit.category).toBe("healthy-open")
		expect(audit.authorId).toBe("UAUTHOR")
		expect(audit.reminderTs).toBe("1757.0002")
	})

	test("reads a still-open reminder with a separate resolved ack as stale-resolved, whoever the ack names", () => {
		const dashAck = thread([
			parent(["safari-loading"]),
			botReply(),
			botReply({ text: "oh! <@UHELPER> has this one sorted – you're all set!", ts: "1757.0003" }),
		])
		expect(dashAck.category).toBe("stale-resolved")
		expect(dashAck.ackResolvedBy).toBe("UHELPER")
		expect(dashAck.ackTs).toBe("1757.0003")

		const legacyAck = thread([
			parent(),
			botReply(),
			botReply({ text: "You're all set — <@UHELPER> marked this as helped.", ts: "1757.0004" }),
		])
		expect(legacyAck.category).toBe("stale-resolved")
		expect(legacyAck.ackResolvedBy).toBe("UHELPER")
	})

	test("keeps a reopen-carrying reminder healthy-resolved even with a separate ack alongside", () => {
		const audit = thread([
			parent(),
			botReply({ blocks: [{ block_id: "reopen_actions", elements: [], type: "actions" }] }),
			botReply({ text: "oh! <@UHELPER> has this one sorted, so you're all set!", ts: "1757.0003" }),
		])
		expect(audit.category).toBe("healthy-resolved")
		expect(audit.ackTs).toBeNull()
	})

	test("reads a reminder carrying the reopen button as healthy-resolved", () => {
		const audit = thread([
			parent(["white-checkbox-checkbox-checkbox"]),
			botReply({ blocks: [{ block_id: "reopen_actions", elements: [], type: "actions" }] }),
		])
		expect(audit.category).toBe("healthy-resolved")
	})

	test("reads a resolved note with no actions as healthy-resolved, the pre-reopen-button resolved shape", () => {
		const audit = thread([
			parent(),
			botReply({
				blocks: [
					{
						block_id: "ticket_resolved",
						elements: [{ text: "✅ helped by <@UHELPER>", type: "mrkdwn" }],
						type: "context",
					},
				],
				text: "oh! <@UHELPER> has this one sorted, so you're all set!",
			}),
		])
		expect(audit.category).toBe("healthy-resolved")
	})

	test("flags a clobbered reminder on a still-open ticket as a candidate", () => {
		const byReaction = thread([parent(["safari-loading"]), botReply({ blocks: undefined, text: DENIAL })])
		expect(byReaction.category).toBe("candidate")
		expect(byReaction.reminderText).toBe(DENIAL)

		const byMirror = thread([parent(), botReply({ blocks: undefined, text: DENIAL })], null, {
			resolvedBy: null,
			state: "queued",
			ts: "1757.0010",
		})
		expect(byMirror.category).toBe("candidate")
	})

	test("leaves a clobbered reminder on an already-resolved ticket out of the candidate list", () => {
		const byDb = thread([parent(), botReply({ blocks: undefined, text: DENIAL })], {
			authorSlackId: "UAUTHOR",
			resolvedAt: "2026-09-20T00:00:00.000Z",
		})
		expect(byDb.category).toBe("clobbered-resolved")

		const byReaction = thread([
			parent(["white-checkbox-checkbox-checkbox"]),
			botReply({ blocks: undefined, text: DENIAL }),
		])
		expect(byReaction.category).toBe("clobbered-resolved")

		const byMirror = thread([parent(), botReply({ blocks: undefined, text: DENIAL })], null, {
			resolvedBy: "UHELPER",
			state: "resolved-edited",
			ts: "1757.0010",
		})
		expect(byMirror.category).toBe("clobbered-resolved")
		expect(byMirror.mirrorResolvedBy).toBe("UHELPER")
	})

	test("sends a clobbered reminder with conflicting or missing evidence to review, never to candidates", () => {
		const conflicting = thread([parent(["safari-loading"]), botReply({ blocks: undefined, text: DENIAL })], {
			authorSlackId: "UAUTHOR",
			resolvedAt: "2026-09-20T00:00:00.000Z",
		})
		expect(conflicting.category).toBe("needs-review")

		const noEvidence = thread([parent(), botReply({ blocks: undefined, text: DENIAL })])
		expect(noEvidence.category).toBe("needs-review")
	})

	test("reads a standalone resolved ack from before in-place edits as legacy, not clobbered", () => {
		const audit = thread([
			parent(),
			botReply({ blocks: undefined, text: "You're all set — <@UHELPER> marked this as helped." }),
		])
		expect(audit.category).toBe("legacy-ack")

		const dashVariant = thread([
			parent(),
			botReply({
				blocks: undefined,
				text: "oh! <@UHELPER> has this one sorted – you're all set! if anything else comes up, just send another message",
			}),
		])
		expect(dashVariant.category).toBe("legacy-ack")
	})

	test("reads no bot reply, and an unknown bot message, without calling either a candidate", () => {
		expect(thread([parent()]).category).toBe("no-reminder")
		expect(thread([]).category).toBe("no-reminder")
		expect(thread([parent(), botReply({ blocks: undefined, text: "something unexpected" })]).category).toBe(
			"unrecognized-bot-message",
		)
	})

	test("prefers a later bot reply carrying actions over an earlier odd one", () => {
		const audit = thread([
			parent(),
			botReply({ blocks: undefined, text: "something unexpected" }),
			botReply({ ts: "1757.0003" }),
		])
		expect(audit.category).toBe("healthy-open")
		expect(audit.reminderTs).toBe("1757.0003")
	})

	test("takes the author from the database row when one exists", () => {
		const audit = thread([parent(), botReply({ blocks: undefined, text: DENIAL })], {
			authorSlackId: "UINDATABASE",
			resolvedAt: null,
		})
		expect(audit.authorId).toBe("UINDATABASE")
	})
})
