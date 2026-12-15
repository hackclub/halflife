import type { Phase } from "@/lib/enums"

/** A review push: decisions between `start` and the end of `lastDay` (program timezone), optionally with a team target and a per-reviewer incentive. */
export interface ReviewPush {
	/**
	 * Every hand-in in the queue at `at` (of `phase`, when given) to be reviewed by the end of `lastDay`, program timezone. The set is rebuilt from hand-in and resolution times, so it stays the same however the queue moves after.
	 */
	checkpoint?: { at: Date; lastDay: string; phase?: Phase }
	/** The last calendar day that counts, `YYYY-MM-DD` in the program timezone. */
	lastDay: string
	/** The per-reviewer count for the push's incentive. Absent when there is none. */
	perReviewer?: number
	/** What reaching `perReviewer` earns, for the panel's note. */
	reward?: string
	/** When counting starts. */
	start: Date
	/** The team target. Absent when there is none. */
	target?: number
	/** The panel heading. */
	title: string
}

/**
 * The review pushes shown on the admin reviews tab, newest first. The first is the current one and is shown open; the rest are folded away under it.
 *
 * Staff (`@hackclub.com` addresses) are left out of the counts. Empty the list to take the panels off the tab.
 */
export const REVIEW_PUSHES: ReviewPush[] = [
	{
		// Week 6, set on 14 December: 250 reviews by the end of Sunday 20 December (when design hand-ins close), 25 each, and every design hand-in in the queue at 2:54pm ET on the 14th (140) reviewed by the end of Friday the 18th.
		checkpoint: { at: new Date("2026-12-14T19:54:00Z"), lastDay: "2026-12-18", phase: "DESIGN" },
		lastDay: "2026-12-20",
		perReviewer: 25,
		reward: "a hoodie, or embroidery on the hoodie for anyone who already earned one",
		// Monday 14 December, midnight in the program timezone (America/New_York): straight after the hoodie push ended.
		start: new Date("2026-12-14T05:00:00Z"),
		target: 250,
		title: "Week 6 push: 250 reviews",
	},
	{
		// The reviewer hoodie push announced in #half-life-review: 200 reviews by the end of Sunday 13 December, and a hoodie for everyone who does 25 of them.
		lastDay: "2026-12-13",
		perReviewer: 25,
		reward: "a hoodie",
		start: new Date("2026-12-07T16:51:48Z"),
		target: 200,
		title: "Hoodie push: 200 reviews",
	},
]

/** Reviewers whose decisions do not count towards the team goal. */
export const STAFF_EMAIL_DOMAIN = "@hackclub.com"

/**
 * The first-review age target in days (P1 #14 decision, 15 Dec 2026): a first hand-in still waiting this long is past target.
 *
 * Visibility only: the queue's Waiting facet, the admin queue figures and the daily Slack summary all read it, but
 * nothing reorders the pull queue or posts a separate breach alert.
 */
export const FIRST_REVIEW_TARGET_DAYS = 14

/** Most live claims one reviewer may hold at once (P1 #14 decision, 15 Dec 2026), so nobody can lock up the queue. */
export const MAX_LIVE_CLAIMS_PER_REVIEWER = 5
