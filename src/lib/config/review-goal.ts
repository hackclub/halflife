/**
 * The reviewer hoodie push announced in #half-life-review: 200 reviews from the review team between the announcement and the end of Sunday 13 December (program timezone), and a hoodie for everyone who does 25 of them.
 *
 * Staff (`@hackclub.com` addresses) are left out of the count. Set to null once the push is over to take the panel off the reviews tab.
 */
export const REVIEW_GOAL: {
	/** The last calendar day that counts, `YYYY-MM-DD` in the program timezone. */
	lastDay: string
	perReviewer: number
	/** The announcement. */
	start: Date
	target: number
} | null = {
	lastDay: "2026-12-13",
	perReviewer: 25,
	start: new Date("2026-12-07T16:51:48Z"),
	target: 200,
}

/** Reviewers whose decisions do not count towards the team goal. */
export const STAFF_EMAIL_DOMAIN = "@hackclub.com"
