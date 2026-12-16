import { describe, expect, test } from "bun:test"
import type { SlackBlock } from "@/lib/site/slack"
import {
	HELP_THREAD_REMINDERS,
	REOPEN_ACTIONS_BLOCK_ID,
	RESOLVED_CONTEXT_BLOCK_ID,
	SELF_RESOLVE_ACTIONS_BLOCK_ID,
	staffCloseBlocks,
	staffClosedAck,
	threadResolveActions,
} from "@/lib/site/tickets"

const ref = {
	authorId: "U1",
	helpChannel: "C-help",
	helpTs: "1.1",
	permalink: null,
	ticketsChannel: "C-tickets",
	ticketsTs: "2.2",
}

describe("staffCloseBlocks", () => {
	const open: SlackBlock[] = [
		{ text: { text: HELP_THREAD_REMINDERS, type: "mrkdwn" }, type: "section" },
		threadResolveActions(ref),
	]

	test("takes the open buttons off and leaves a closed note with a reopen button", () => {
		const blocks = staffCloseBlocks(open, "stale", ref)
		const ids = blocks.map(block => block.block_id)
		expect(ids).not.toContain(SELF_RESOLVE_ACTIONS_BLOCK_ID)
		expect(ids).toContain(RESOLVED_CONTEXT_BLOCK_ID)
		expect(ids).toContain(REOPEN_ACTIONS_BLOCK_ID)
		expect(JSON.stringify(blocks)).toContain("closed by the Half Life team, as stale")
	})

	test("replaces an earlier closed note rather than stacking a second one", () => {
		const once = staffCloseBlocks(open, "stale", ref)
		const twice = staffCloseBlocks(once, "superseded", ref)
		expect(twice.filter(block => block.block_id === RESOLVED_CONTEXT_BLOCK_ID)).toHaveLength(1)
		expect(JSON.stringify(twice)).toContain("as superseded")
	})

	test("leaves out the reopen button when there is no reference to rebuild it from", () => {
		const blocks = staffCloseBlocks(open, "superseded")
		expect(blocks.map(block => block.block_id)).not.toContain(REOPEN_ACTIONS_BLOCK_ID)
	})
})

describe("staffCloseBlocks for a helped close", () => {
	test("credits the Half Life team, not a person", () => {
		const blocks = staffCloseBlocks(undefined, "helped", ref)
		expect(JSON.stringify(blocks)).toContain("helped by the Half Life team")
		expect(JSON.stringify(blocks)).not.toContain("closed by the Half Life team")
	})
})

describe("staffClosedAck", () => {
	test("says why the ticket closed, for each reason", () => {
		expect(staffClosedAck("superseded")).toContain("moved on")
		expect(staffClosedAck("stale")).toContain("sitting here")
		expect(staffClosedAck("helped")).toContain("sorted")
		expect(staffClosedAck("helped")).not.toContain("closed")
	})
})
