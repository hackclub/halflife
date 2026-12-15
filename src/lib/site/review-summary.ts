import { FIRST_REVIEW_TARGET_DAYS } from "@/lib/config/review-goal"
import db from "@/lib/prisma8"
import { ANONYMOUS_ARI, type ProjectReviewStats, type WeekReviewProgress } from "./review-store"
import { getSlackUserNames } from "./slack"
import { countedLine, creditedLine, rankedShareBoard, renderSummary, type SummaryBoard, shareBar } from "./summary"

/**
 * The daily project-review summary, the same post as the ticket summary with review nouns.
 *
 * Reviewers are Half Life users rather than Slack ids, so the board's keys have to be resolved to a Slack account before a name can be asked for. One query and one batched lookup cover both boards: the daily ten are usually also on the last 7 days ten, and users.info is rate-limited.
 */

/**
 * Display names for both boards at once.
 *
 * Emails are matched to accounts case-insensitively, since the address recorded at decision time is whatever the reviewer typed or Ari reported. An address with no account – an external Ari reviewer – falls back to the name recorded beside it on the review, then to the address itself, so the row always has something to print. Ari's anonymous decisions are simply Ari.
 */
async function namesFor(entries: ProjectReviewStats["leaderboard"]): Promise<Map<string, string>> {
	const names = new Map<string, string>()
	const emails = [...new Set(entries.map(entry => entry.email))].filter(email => email !== ANONYMOUS_ARI)
	if (emails.length === 0) {
		for (const entry of entries) names.set(entry.email, "Ari")
		return names
	}

	const users = await db.orm.public.User.where(user => user.email.in(emails))
		.select("displayName", "email", "name", "slackId")
		.all()
	const byEmail = new Map(users.map(user => [user.email.trim().toLowerCase(), user]))

	const slackNames = await getSlackUserNames(users.flatMap(user => (user.slackId ? [user.slackId] : [])))

	for (const entry of entries) {
		if (entry.email === ANONYMOUS_ARI) {
			names.set(entry.email, "Ari")
			continue
		}
		const user = byEmail.get(entry.email.trim().toLowerCase())
		names.set(
			entry.email,
			(user?.slackId ? slackNames.get(user.slackId) : null)
				?? user?.displayName
				?? user?.name
				?? entry.name
				?? entry.email,
		)
	}
	return names
}

/**
 * One week's progress as a text bar: `week 1 · PCBs  ████████████░░░░░░░░   12/20  60%`.
 *
 * Inside a fenced block Slack renders monospace, so the label is padded to the longest week, the bar is a fixed width, and the count and share are padded too – every column lands in the same place on every row. A week with no named projects yet reads `0/0 0%` rather than dividing by zero.
 */
function weekBarLine(row: WeekReviewProgress, labelWidth: number, countWidth: number): string {
	const share = row.total === 0 ? 0 : row.reviewed / row.total
	const count = `${row.reviewed}/${row.total}`.padStart(countWidth)
	const pct = `${Math.round(share * 100)}%`.padStart(4)
	return `${`week ${row.week} · ${row.label}`.padEnd(labelWidth)} ${shareBar(share)} ${count} ${pct}`
}

/**
 * The per-week progress section, or null before the programme starts.
 *
 * Fenced so Slack renders it monospace – without the fence the bars wobble in a proportional font and the columns stop lining up. A `SummaryBoard` rather than a special case, so the overflow note and the "no one yet" fallback keep working the way the leaderboards use them; with at most five weeks neither can trigger.
 */
function weekProgressSection(byWeek: WeekReviewProgress[]): SummaryBoard | null {
	if (byWeek.length === 0) return null
	const labelWidth = Math.max(...byWeek.map(row => `week ${row.week} · ${row.label}`.length))
	const countWidth = Math.max(...byWeek.map(row => `${row.reviewed}/${row.total}`.length))
	const lines = ["```", ...byWeek.map(row => weekBarLine(row, labelWidth, countWidth)), "```"]
	return { lines, title: ":bar_chart: reviewed by week", total: byWeek.length }
}

export async function buildReviewSummary(stats: ProjectReviewStats): Promise<string> {
	const daily = stats.leaderboard
	const recent = stats.last7DaysLeaderboard
	const names = await namesFor([...daily, ...recent])

	const weekly = weekProgressSection(stats.byWeek)

	return renderSummary({
		boards: [
			rankedShareBoard(
				":yay-peace: today's leaderboard",
				daily.map(row => ({ count: row.reviewed, name: names.get(row.email) ?? row.email })),
				daily.reduce((n, row) => n + row.reviewed, 0),
			),
			rankedShareBoard(
				":yay-blush-2: last 7 days leaderboard",
				recent.map(row => ({ count: row.reviewed, name: names.get(row.email) ?? row.email })),
				recent.reduce((n, row) => n + row.reviewed, 0),
			),
			...(weekly ? [weekly] : []),
		],
		headline: `${countedLine(
			stats.submitted,
			{ plural: "submissions", singular: "submission" },
			{ plural: "were handed in", singular: "was handed in" },
		)} and ${creditedLine(stats.reviewed, "review")}${
			stats.firstWaitingPastTarget > 0 && stats.oldestFirstPending !== null
				? ` · ${stats.firstWaitingPastTarget} first hand-in${stats.firstWaitingPastTarget === 1 ? "" : "s"} past ${FIRST_REVIEW_TARGET_DAYS}d (oldest ${stats.oldestFirstPending.ageDays}d, since ${stats.oldestFirstPending.submittedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })})`
				: ""
		}`,
	})
}
