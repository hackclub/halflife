import { expect, test } from "bun:test"
import { hidePeopleContact } from "@/lib/queries/review-contact"

const decision = () => ({
	reviewer: { name: "Reviewer", slackId: "U-reviewer" },
	reviewerEmail: "reviewer@example.com",
})

test("nobody named on a submission keeps a Slack id or email", () => {
	const detail = {
		priorReviews: [decision(), { reviewer: null, reviewerEmail: "old@example.com" }],
		submission: {
			dispute: { messages: [{ author: { name: "Maker", slackId: "U-maker" } }, { author: null }] },
			reviews: [decision()],
		},
	}
	hidePeopleContact(detail)
	const sent = JSON.stringify(detail)
	expect(sent).not.toContain("U-")
	expect(sent).not.toContain("@")
	expect(sent).toContain("Reviewer")
})
