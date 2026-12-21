import { DAY_MS, HOUR_MS } from "@/lib/time"

/**
 * The programme's Net Promoter Score, from the answers the dashboard prompt collects.
 *
 * The score is the standard one: promoters (9-10) minus detractors (0-6) as a share of everyone who answered, so it runs from -100 to 100. Passives (7-8) count towards the total but not either side of it.
 *
 * Kept apart from the Airtable read that gathers the answers so the arithmetic can be tested without a base: the storage side is in `lib/airtable/nps`.
 */
export interface NpsSummary {
	/** Answers scoring 0-6. */
	detractors: number
	/** Answers scoring 7-8. */
	passives: number
	/** Answers scoring 9-10. */
	promoters: number
	/** Every valid score counted, which is the denominator of the score. */
	responses: number
	/** Promoter share minus detractor share, rounded to a whole point. Null when nobody has answered. */
	score: number | null
}

/**
 * Summarise a set of scores.
 *
 * Only integers from 0 to 10 are counted. The form already enforces that, but a score edited by hand in Airtable should not be able to pull the programme's number somewhere the scale cannot go – an unreadable value is left out rather than guessed at.
 */
/** The score from its counts: promoter share minus detractor share, rounded to a whole point. Null when nobody has answered. */
const npsScore = (promoters: number, detractors: number, responses: number): number | null =>
	responses === 0 ? null : Math.round(((promoters - detractors) / responses) * 100)

export function summariseNps(scores: Iterable<number>): NpsSummary {
	let detractors = 0
	let passives = 0
	let promoters = 0

	for (const score of scores) {
		if (!Number.isInteger(score) || score < 0 || score > 10) continue
		if (score <= 6) detractors++
		else if (score <= 8) passives++
		else promoters++
	}

	const responses = detractors + passives + promoters
	return {
		detractors,
		passives,
		promoters,
		responses,
		score: npsScore(promoters, detractors, responses),
	}
}

/** How far back the admin panel's recent figure reaches: answers from the last ten days, so a shift in sentiment shows up before it dissolves into the round's whole history. */
export const RECENT_NPS_DAYS = 10

/** One answer with when it was given. The date is null when the row carries none – copied or hand-edited rows may not have one – and an unreadable date arrives as an invalid Date, which the window check leaves out either way. */
export interface DatedNpsScore {
	answeredAt: Date | null
	score: number
}

/**
 * The score over just the last {@link RECENT_NPS_DAYS} days of answers.
 *
 * The window is the trailing span ending at `now`: an answer exactly ten days old counts, one a moment older does not, and neither does a future-dated one. Answers with no usable date never count here – they still count towards the round's whole-history score, which is {@link summariseNps}'s job.
 */
export function summariseRecentNps(answers: Iterable<DatedNpsScore>, now: Date): NpsSummary {
	const cutoff = now.getTime() - RECENT_NPS_DAYS * DAY_MS
	const scores: number[] = []
	for (const answer of answers) {
		if (answer.answeredAt === null) continue
		const at = answer.answeredAt.getTime()
		if (at >= cutoff && at <= now.getTime()) scores.push(answer.score)
	}
	return summariseNps(scores)
}

/**
 * Pool several summaries into one all-time score, by adding their counts and applying the same arithmetic to the totals.
 *
 * A null summary – a round that could not be read – contributes nothing, so one missing round still leaves a figure from the rounds that answered. Someone who answered two rounds counts in each, as they do in each round's own score: pooling rounds is not deduplicating people.
 */
export function combineNpsSummaries(summaries: Iterable<NpsSummary | null>): NpsSummary {
	let detractors = 0
	let passives = 0
	let promoters = 0

	for (const summary of summaries) {
		if (summary === null) continue
		detractors += summary.detractors
		passives += summary.passives
		promoters += summary.promoters
	}

	const responses = detractors + passives + promoters
	return {
		detractors,
		passives,
		promoters,
		responses,
		score: npsScore(promoters, detractors, responses),
	}
}

/**
 * Whether an account joined less than a day ago. The prompt is held back for that long, because it asks for a score before someone has had a chance to use the site. Once a full day has passed it is asked as normal.
 */
export const isWithinFirstDay = (joinedAt: Date, now: Date): boolean => now.getTime() - joinedAt.getTime() < DAY_MS

/** What a maker has actually done on Half Life, as the three facts the prompt gate reads. */
export interface NpsActivity {
	posts: boolean
	sessions: boolean
	submissions: boolean
}

/**
 * Whether an account has used Half Life at all: a journal session, a hand-in, or a posted reel.
 *
 * Account age alone never made someone ready to score the programme – accounts sat untouched past their first day (signed up, onboarded, never journalled) and met the blocking prompt as their first real interaction, which is what the detractor comments about scoring before using the site are describing. Onboarding completion does not count either: the first devlog is the first use the prompt has anything to ask about.
 */
export const hasUsedSite = (activity: NpsActivity): boolean =>
	activity.posts || activity.sessions || activity.submissions

/** An NPS round. Round 1 was answered on the Signups table and is only summarised now; the prompt asks the current round. */
export type NpsRound = 1 | 2 | 3

/**
 * Every NPS round there has been, oldest first.
 *
 * Adding a round is adding it to {@link NpsRound} and to this list (and pointing {@link CURRENT_NPS_ROUND} at it): the exhaustive walk table in `lib/airtable/nps` then refuses to compile until the new round has a walk, and every surface that lists rounds – the admin panel today – picks it up from here rather than naming rounds itself.
 */
export const NPS_ROUNDS: readonly NpsRound[] = [1, 2, 3]

/** The round the dashboard prompt asks now. */
export const CURRENT_NPS_ROUND: NpsRound = 3

/** The round as the NPS table's `Round` select names it. */
export const npsRoundLabel = (round: NpsRound): string => `Round ${round}`

/** An answer's key in the NPS table: its round and an id, so each person answers each round once and the app can upsert on it. */
export const npsRoundKey = (round: NpsRound, id: string): string => `${round}:${id}`

/** How long after the score the corner card offering the text answers can be dismissed. */
export const NPS_DISMISS_AFTER_MS = 12 * HOUR_MS

/** Whether the corner card can be dismissed yet. A score with no usable time can be: nothing says it is recent. */
export const canDismissNpsCard = (scoredAt: number | null, now: number): boolean =>
	scoredAt === null || now - scoredAt >= NPS_DISMISS_AFTER_MS

/** The fields of one NPS row the gate reads. Every one may be missing or hold something the table should not, so each is checked. */
export interface NpsAnswer {
	answeredAt?: unknown
	howDoingWell: unknown
	howImprove: unknown
	score: unknown
}

/** Whether an answered text is anything at all: whitespace alone is not feedback. */
const hasText = (value: unknown): boolean => typeof value === "string" && value.trim().length > 0

/**
 * Where a person stands in the two-step flow, from their row. A row holding a score number – 0 counts – has answered the first step, and a row holding either text has answered the second. No row means nothing answered yet.
 */
export function npsStateOf(answer: NpsAnswer | null): { score: number | null; scoredAt?: number; textsDone: boolean } {
	if (!answer) return { score: null, textsDone: false }
	const scoredAt = typeof answer.answeredAt === "string" ? Date.parse(answer.answeredAt) : Number.NaN
	return {
		...(Number.isNaN(scoredAt) ? {} : { scoredAt }),
		score: typeof answer.score === "number" ? answer.score : null,
		textsDone: hasText(answer.howDoingWell) || hasText(answer.howImprove),
	}
}
