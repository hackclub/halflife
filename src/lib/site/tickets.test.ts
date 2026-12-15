import { describe, expect, test } from "bun:test"
import { z } from "zod"
import type { SlackBlock } from "@/lib/site/slack"
import {
	ActionTicketRefSchema,
	FAQ_CARD_TITLE,
	HELP_THREAD_REMINDERS,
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
