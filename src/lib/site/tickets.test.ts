import { describe, expect, test } from "bun:test"
import { z } from "zod"
import type { SlackBlock } from "@/lib/site/slack"
import {
	ActionTicketRefSchema,
	closedAck,
	FAQ_CARD_TITLE,
	HELP_THREAD_REMINDERS,
	REOPEN_ACTIONS_BLOCK_ID,
	resolveBlocks,
	resolvedContext,
	SELF_RESOLVE_ACTIONS_BLOCK_ID,
	threadReminderBlocks,
} from "@/lib/site/tickets"

/** The button elements of an actions block, parsed rather than asserted. */
function buttonElements(block: SlackBlock | undefined): { action_id?: string; value?: string }[] {
	return z
		.object({ elements: z.array(z.object({ action_id: z.string().optional(), value: z.string().optional() })) })
		.parse(block).elements
}

const ref = {
	authorId: "UAUTHOR",
	helpChannel: "CHELP",
	helpTs: "1757.0001",
	permalink: "https://hackclub.slack.com/archives/CHELP/p17570001",
	ticketsChannel: "CTICKETS",
	ticketsTs: "1757.0010",
}

describe("threadReminderBlocks", () => {
	test("is the reminders section, the FAQ card, then the resolution buttons, in that order", () => {
		const blocks = threadReminderBlocks(ref)
		expect(blocks.map(block => block.type)).toEqual(["section", "card", "actions"])
		expect(blocks[0]).toEqual({ text: { text: HELP_THREAD_REMINDERS, type: "mrkdwn" }, type: "section" })
		expect(blocks[1]?.title).toEqual({ text: FAQ_CARD_TITLE, type: "mrkdwn", verbatim: false })
		expect(blocks[2]?.block_id).toBe(SELF_RESOLVE_ACTIONS_BLOCK_ID)
	})

	test("both buttons carry the full ref, mirror included, so a restored reminder resolves end to end", () => {
		const elements = buttonElements(threadReminderBlocks(ref).at(-1))
		expect(elements.map(element => element.action_id)).toEqual(["mark_resolved_by_author", "mark_helped_from_thread"])
		for (const element of elements) expect(ActionTicketRefSchema.parse(JSON.parse(element.value ?? ""))).toEqual(ref)
	})

	test("omits the mirror ts when none is passed, and the ref still validates", () => {
		const threadRef = {
			authorId: ref.authorId,
			helpChannel: ref.helpChannel,
			helpTs: ref.helpTs,
			permalink: ref.permalink,
			ticketsChannel: ref.ticketsChannel,
		}
		const elements = buttonElements(threadReminderBlocks(threadRef).at(-1))
		expect(elements).toHaveLength(2)
		for (const element of elements)
			expect(ActionTicketRefSchema.parse(JSON.parse(element.value ?? ""))).toEqual(threadRef)
	})
})

describe("generic resolved restore", () => {
	test("closedAck names no helper", () => {
		expect(closedAck()).toContain("sorted, so you're all set!")
		expect(closedAck()).not.toContain("<@")
	})

	test("a null closer resolves to the team note, with the reopen button and no resolution buttons", () => {
		expect(resolvedContext(null)).toEqual({
			block_id: "ticket_resolved",
			elements: [{ text: "✅ helped by the Half Life team", type: "mrkdwn" }],
			type: "context",
		})
		const blocks = resolveBlocks(threadReminderBlocks(ref), null, undefined, ref)
		const ids = blocks.map(block => block.block_id)
		expect(ids).toContain(REOPEN_ACTIONS_BLOCK_ID)
		expect(ids).not.toContain(SELF_RESOLVE_ACTIONS_BLOCK_ID)
		expect(JSON.stringify(blocks)).not.toContain("helped by <@")
	})

	test("a named closer still resolves to their mention, unchanged", () => {
		expect(resolvedContext("UHELPER", "marked it themselves")).toEqual({
			block_id: "ticket_resolved",
			elements: [{ text: "✅ helped by <@UHELPER>: marked it themselves", type: "mrkdwn" }],
			type: "context",
		})
	})
})
