import { describe, expect, test } from "bun:test"
import { parseHelpTicketRefs } from "@/lib/help-ticket-ref"
import { slackThreadUrl } from "@/lib/routes"

describe("parseHelpTicketRefs", () => {
	test("reads timestamps, permalinks and thread links, without repeats", () => {
		const text = [
			"1757000001.000100",
			"https://hackclub.enterprise.slack.com/archives/CHELP/p1757000002000200,",
			`<${slackThreadUrl("CHELP", "1757000003.000300")}|open the thread>`,
			"1757000001.000100",
		].join(" ")
		expect(parseHelpTicketRefs(text).helpTs).toEqual(["1757000001.000100", "1757000002.000200", "1757000003.000300"])
	})

	test("a link to a reply names its thread", () => {
		const link = "https://hackclub.slack.com/archives/CHELP/p1757000009000900?thread_ts=1757000001.000100&cid=CHELP"
		expect(parseHelpTicketRefs(link).helpTs).toEqual(["1757000001.000100"])
	})

	test("reports what it cannot read", () => {
		expect(parseHelpTicketRefs("hello")).toEqual({ helpTs: [], unread: ["hello"] })
	})
})
