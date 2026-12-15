import { describe, expect, test } from "bun:test"
import { Phase } from "@/lib/enums"
import { fundingIssuedMessage } from "@/lib/notifications"

describe("fundingIssuedMessage", () => {
	test("says the card was issued, for how much, and what to do next", () => {
		expect(
			fundingIssuedMessage(
				{ amountCents: 2599, phase: Phase.DESIGN, themeProjectId: "project-1" },
				{ title: "Starbie" },
			),
		).toEqual({
			note: null,
			prose: [
				"Good news: your grant card for Starbie was issued ($25.99). Check your email from HCB for the card, then order your parts from the vendors on your BOM.",
			],
		})
	})

	test("keeps whole dollars whole", () => {
		const message = fundingIssuedMessage(
			{ amountCents: 6500, phase: Phase.DESIGN, themeProjectId: "project-1" },
			{ title: "Merbl run" },
		)
		expect(message.prose[0]).toContain("($65.00)")
	})
})
