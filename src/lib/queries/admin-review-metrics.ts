import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { FIRST_REVIEW_TARGET_DAYS, REVIEW_PUSHES, type ReviewPush, STAFF_EMAIL_DOMAIN } from "@/lib/config/review-goal"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewPass, ReviewResult } from "@/lib/enums"
import { median } from "@/lib/numbers"
import db from "@/lib/prisma8"
import { getProgramSettings, startOfDay } from "@/lib/program"
import { ANONYMOUS_ARI, SYSTEM_ARI } from "@/lib/site/review-store"
import { getSlackUserNames } from "@/lib/site/slack"
import { calendarDay, DAY_MS, eachDayBetween, formatDbTimestamp, parseDbTimestamp, zonedWallTime } from "@/lib/time"

interface Reviewer {
	displayName: string | null
	email: string
	id: string
	name: string | null
	slackName: string | null
}

/** Reviewers by id, each with their Slack display name looked up from Slack (cached per instance). */
async function loadReviewers(ids: string[]): Promise<Map<string, Reviewer>> {
	if (ids.length === 0) return new Map()
	const users = await db.orm.public.User.where(user => user.id.in(ids))
		.select("displayName", "email", "id", "name", "slackId")
		.all()
	const slackNames = await getSlackUserNames(users.flatMap(user => (user.slackId ? [user.slackId] : [])))
	return new Map(
		users.map(user => {
			const slackName = user.slackId ? slackNames.get(user.slackId) : undefined
			// A failed lookup comes back as a `<@id>` mention, which only renders in Slack.
			return [
				user.id,
				{
					displayName: user.displayName,
					email: user.email,
					id: user.id,
					name: user.name,
					slackName: slackName && !slackName.startsWith("<@") ? slackName : null,
				},
			]
		}),
	)
}

/** A reviewer is shown by their Slack name, falling back to their site name when Slack has none for them. */
function reviewerName(user: Reviewer | undefined): string | null {
	return user?.slackName || displayName(user)
}

export interface QueuePhaseMetrics {
	/** Open hand-ins by how long they have waited: under a day, 1-3 days, 3-7 days, a week to a month, a month or more. */
	ages: [number, number, number, number, number]
	/** Open hand-ins a reviewer holds a live claim on. */
	claimed: number
	/** Median wait of the open first hand-ins only – the figure the first-review target is judged on. */
	firstMedianWaitMs: number | null
	/** Open first hand-ins waiting at least the target (`FIRST_REVIEW_TARGET_DAYS`). */
	firstOverTarget: number
	/** 90th-percentile wait of the open first hand-ins only. */
	firstP90WaitMs: number | null
	medianWaitMs: number | null
	oldestWaitMs: number | null
	open: number
	phase: Phase
	/** The open hand-ins that follow an earlier hand-in for the same project and phase. */
	resubmissions: number
}

export interface ThroughputWindow {
	approved: number
	days: number
	/** Hand-ins in the window that were the project's first for their phase. */
	firstSubmitted: number
	medianTurnaroundMs: number | null
	rejected: number
	resolved: number
	/** Hand-ins in the window that followed an earlier hand-in for the same project and phase. */
	resubmitted: number
	returned: number
	submitted: number
}

export interface ThroughputDay {
	approved: number
	day: string
	rejected: number
	resolved: number
	returned: number
	submitted: number
}

/** Open hand-ins at the end of one program-timezone day, or now for today. */
export interface QueueDay {
	build: number
	day: string
	design: number
}

export interface ReviewQueueMetrics {
	daily: ThroughputDay[]
	openDisputes: number
	openFlags: number
	phases: QueuePhaseMetrics[]
	/** The queue's size over the same 28 days as `daily`. */
	queue: QueueDay[]
	/** First hand-ins against resubmissions: what the extra rounds cost and how they fare. */
	resubmissions: ResubmissionMetrics
	windows: ThroughputWindow[]
}

/** One round's resolved hand-ins over the last 30 days, by outcome. */
export interface ResubmissionOutcome {
	approved: number
	medianTurnaroundMs: number | null
	rejected: number
	returned: number
}

export interface ResubmissionMetrics {
	/** Resolved first hand-ins, last 30 days. */
	first: ResubmissionOutcome
	/** Median time from a changes-requested decision to the maker's next hand-in, for resubmissions handed in during the last 30 days. Null when none qualify. */
	medianResubmitGapMs: number | null
	/** Open hand-ins that are resubmissions, right now. */
	open: number
	/** Resolved resubmissions, last 30 days. */
	resubmitted: ResubmissionOutcome
}

/** The nearest-rank 90th percentile of a set of waits, or null for none. */
const p90Wait = (waits: number[]): number | null => {
	if (waits.length === 0) return null
	const sorted = waits.toSorted((a, b) => a - b)
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? null
}

/**
 * The review queues as they stand, and how fast they are moving.
 *
 * "Open" is the same set the /reviews queue lists: hand-ins with no resolution on projects that still exist. Turnaround is a resolved hand-in's submit-to-resolve time, so a resubmission is timed from its own hand-in rather than the project's first.
 *
 * A resubmission is any hand-in that follows an earlier hand-in for the same project and phase – the same test the queue's Resub tag uses (lib/review-platform/queue-search), so the counts here and the tag there cannot disagree. It is deliberately not the submission-budget count in lib/resubmissions, which grandfathers hand-ins from before the limit began: this asks what actually came back, not what still counts against a maker's three.
 */
export async function getReviewQueueMetrics(now: Date = new Date()): Promise<ReviewQueueMetrics> {
	const nowMs = now.getTime()
	const since30 = formatDbTimestamp(new Date(nowMs - 30 * DAY_MS))
	const [{ programTimezone }, open, resolved, everySubmission, disputes, flags] = await Promise.all([
		getProgramSettings(),
		db.orm.public.PhaseSubmission.where({ resolvedAt: null })
			.where(submission => submission.themeProject.some(project => project.deletedAt.isNull()))
			.select("createdAt", "id", "phase")
			.include("claim", claim => claim.select("expiresAt"))
			.all(),
		db.orm.public.PhaseSubmission.where(submission => submission.resolvedAt.gte(since30))
			.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult")
			.all(),
		// Every hand-in, so each one's round – first, or which resubmission – can be read off its predecessors in the same project and phase.
		db.orm.public.PhaseSubmission.select(
			"createdAt",
			"id",
			"phase",
			"resolvedAt",
			"resolvedResult",
			"themeProjectId",
		).all(),
		db.orm.public.ReviewDispute.where({ resolvedAt: null }).aggregate(a => ({ count: a.count() })),
		db.orm.public.ReviewNote.where({ clearedAt: null, flag: true }).aggregate(a => ({ count: a.count() })),
	])

	// Each hand-in's round within its project and phase, oldest first: 0 is the first hand-in, anything above it a resubmission. The id breaks a same-timestamp tie, so two rows written in the same millisecond still take one round each.
	const roundOf = new Map<string, number>()
	const byProjectPhase = new Map<string, typeof everySubmission>()
	for (const submission of everySubmission) {
		const key = `${submission.themeProjectId}:${submission.phase}`
		const group = byProjectPhase.get(key) ?? []
		group.push(submission)
		byProjectPhase.set(key, group)
	}
	for (const group of byProjectPhase.values()) {
		const ordered = group.toSorted(
			(a, b) =>
				parseDbTimestamp(a.createdAt).getTime() - parseDbTimestamp(b.createdAt).getTime() || a.id.localeCompare(b.id),
		)
		for (const [index, submission] of ordered.entries()) roundOf.set(submission.id, index)
	}
	const isResubmission = (id: string): boolean => (roundOf.get(id) ?? 0) > 0

	const phases = [Phase.DESIGN, Phase.BUILD].map(phase => {
		const rows = open.filter(row => row.phase === phase)
		const waits = rows.map(row => nowMs - parseDbTimestamp(row.createdAt).getTime())
		const ages: [number, number, number, number, number] = [0, 0, 0, 0, 0]
		for (const wait of waits)
			ages[wait < DAY_MS ? 0 : wait < 3 * DAY_MS ? 1 : wait < 7 * DAY_MS ? 2 : wait < 30 * DAY_MS ? 3 : 4] += 1
		const firstWaits = rows
			.filter(row => !isResubmission(row.id))
			.map(row => nowMs - parseDbTimestamp(row.createdAt).getTime())
		return {
			ages,
			claimed: rows.filter(row => row.claim && parseDbTimestamp(row.claim.expiresAt).getTime() > nowMs).length,
			firstMedianWaitMs: median(firstWaits),
			firstOverTarget: firstWaits.filter(wait => wait >= FIRST_REVIEW_TARGET_DAYS * DAY_MS).length,
			firstP90WaitMs: p90Wait(firstWaits),
			medianWaitMs: median(waits),
			oldestWaitMs: waits.length === 0 ? null : Math.max(...waits),
			open: rows.length,
			phase,
			resubmissions: rows.filter(row => isResubmission(row.id)).length,
		}
	})

	const resolvedRows = resolved.flatMap(row =>
		row.resolvedAt
			? [
					{
						at: parseDbTimestamp(row.resolvedAt),
						from: parseDbTimestamp(row.createdAt),
						phase: row.phase,
						resubmission: isResubmission(row.id),
						result: row.resolvedResult,
					},
				]
			: [],
	)
	// Hand-ins from the last 30 days, each with its round, so a window can split its submissions into first hand-ins and resubmissions.
	const submittedRecent = everySubmission
		.map(row => ({ at: parseDbTimestamp(row.createdAt), resubmission: isResubmission(row.id) }))
		.filter(row => row.at.getTime() >= nowMs - 30 * DAY_MS)
	const submittedAt = submittedRecent.map(row => row.at)

	const windows = [1, 7, 30].map(days => {
		const from = days === 1 ? startOfDay(now, programTimezone).getTime() : nowMs - days * DAY_MS
		const inWindow = resolvedRows.filter(row => row.at.getTime() >= from)
		const submittedInWindow = submittedRecent.filter(row => row.at.getTime() >= from)
		return {
			approved: inWindow.filter(row => row.result === ReviewResult.APPROVED).length,
			days,
			firstSubmitted: submittedInWindow.filter(row => !row.resubmission).length,
			medianTurnaroundMs: median(inWindow.map(row => row.at.getTime() - row.from.getTime())),
			rejected: inWindow.filter(row => row.result === ReviewResult.REJECTED).length,
			resolved: inWindow.length,
			resubmitted: submittedInWindow.filter(row => row.resubmission).length,
			returned: inWindow.filter(row => row.result === ReviewResult.RETURNED).length,
			submitted: submittedInWindow.length,
		}
	})

	// The last 28 program-timezone days, oldest first and today included, so a quiet day reads as a zero rather than a gap. 28 rather than 30 so the first day starts inside the 30-day fetch and is never half-counted.
	const dayKeys = eachDayBetween(
		calendarDay(new Date(nowMs - 27 * DAY_MS), programTimezone),
		calendarDay(now, programTimezone),
	)
	const tally = (dates: Date[]) => {
		const counts = new Map<string, number>()
		for (const at of dates) {
			const day = calendarDay(at, programTimezone)
			counts.set(day, (counts.get(day) ?? 0) + 1)
		}
		return counts
	}
	const submittedByDay = tally(submittedAt)
	const resolvedByDay = tally(resolvedRows.map(row => row.at))
	const resultByDay = (result: ReviewResult) =>
		tally(resolvedRows.filter(row => row.result === result).map(row => row.at))
	const approvedByDay = resultByDay(ReviewResult.APPROVED)
	const returnedByDay = resultByDay(ReviewResult.RETURNED)
	const rejectedByDay = resultByDay(ReviewResult.REJECTED)

	// The queue at a moment is every hand-in in before it and not yet resolved by it: today's open set, plus those resolved since. A hand-in resolved after the 30-day fetch's start is in `resolvedRows`, so every day here is whole.
	const openRows = open.map(row => ({ from: parseDbTimestamp(row.createdAt), phase: row.phase }))
	const queueAt = (atMs: number, phase: Phase) =>
		openRows.filter(row => row.phase === phase && row.from.getTime() <= atMs).length
		+ resolvedRows.filter(row => row.phase === phase && row.from.getTime() <= atMs && row.at.getTime() > atMs).length
	const endOfDay = (day: string) => {
		const [year, month, date] = day.split("-").map(Number)
		return Math.min(
			nowMs,
			zonedWallTime(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + 1), programTimezone).getTime(),
		)
	}

	// How the two rounds fare against each other over the resolved hand-ins already fetched, and how long makers took to come back after a changes-requested decision. The gap is read off consecutive hand-ins in the same project and phase, and only a resubmission handed in during the last 30 days counts toward the median, so an old hand-in from before the budget existed cannot move it.
	const outcomeOf = (rows: typeof resolvedRows): ResubmissionOutcome => ({
		approved: rows.filter(row => row.result === ReviewResult.APPROVED).length,
		medianTurnaroundMs: median(rows.map(row => row.at.getTime() - row.from.getTime())),
		rejected: rows.filter(row => row.result === ReviewResult.REJECTED).length,
		returned: rows.filter(row => row.result === ReviewResult.RETURNED).length,
	})
	const resubmitGaps: number[] = []
	for (const group of byProjectPhase.values()) {
		const ordered = group.toSorted(
			(a, b) =>
				parseDbTimestamp(a.createdAt).getTime() - parseDbTimestamp(b.createdAt).getTime() || a.id.localeCompare(b.id),
		)
		for (const [index, submission] of ordered.entries()) {
			if (index === 0) continue
			const previous = ordered[index - 1]
			if (!previous?.resolvedAt || previous.resolvedResult !== ReviewResult.RETURNED) continue
			const handedInAt = parseDbTimestamp(submission.createdAt).getTime()
			if (handedInAt < nowMs - 30 * DAY_MS) continue
			resubmitGaps.push(handedInAt - parseDbTimestamp(previous.resolvedAt).getTime())
		}
	}

	return {
		daily: dayKeys.map(day => ({
			approved: approvedByDay.get(day) ?? 0,
			day,
			rejected: rejectedByDay.get(day) ?? 0,
			resolved: resolvedByDay.get(day) ?? 0,
			returned: returnedByDay.get(day) ?? 0,
			submitted: submittedByDay.get(day) ?? 0,
		})),
		openDisputes: disputes.count,
		openFlags: flags.count,
		phases,
		queue: dayKeys.map(day => {
			const at = endOfDay(day)
			return { build: queueAt(at, Phase.BUILD), day, design: queueAt(at, Phase.DESIGN) }
		}),
		resubmissions: {
			first: outcomeOf(resolvedRows.filter(row => !row.resubmission)),
			medianResubmitGapMs: median(resubmitGaps),
			open: phases.reduce((sum, phase) => sum + phase.resubmissions, 0),
			resubmitted: outcomeOf(resolvedRows.filter(row => row.resubmission)),
		},
		windows,
	}
}

export interface DecisionMix {
	approved: number
	rejected: number
	returned: number
}

/** A decision of a reviewer's that no longer stands, for linking to the ship it was on. */
export interface RevertedReview {
	at: Date | null
	phase: Phase | null
	project: string | null
	submissionId: string
}

export interface ReviewerMetrics {
	/** Ari's automated decisions, which the leaderboard lists but does not rank. */
	automated: boolean
	/** Live claims this reviewer holds right now. */
	claims: number
	/** Live decisions per program-timezone day over the last 14, oldest first. */
	daily: number[]
	/** A stable key: the reviewer's email, or `ari` for Ari's automated decisions. */
	key: string
	last7: number
	last30: number
	lastReviewAt: Date | null
	medianTurnaroundMs: number | null
	/** Live decisions by outcome, per window. */
	mix: { [window in "last7" | "last30" | "today" | "total"]: DecisionMix }
	name: string
	/** Decisions later invalidated (un-approved or reopened by an admin, reverted in Ari, an upheld dispute, or taken back), newest first. */
	reverted: RevertedReview[]
	today: number
	/** Live decisions, all time. */
	total: number
}

const emptyMix = (): DecisionMix => ({ approved: 0, rejected: 0, returned: 0 })

/** The row a reviewer's email counts under: lower-cased, with the automated decisions and rows without an address pooled as Ari. */
const keyOf = (email: string | null | undefined): string => {
	const key = email?.trim().toLowerCase()
	return !key || key === SYSTEM_ARI ? ANONYMOUS_ARI : key
}

/**
 * Every reviewer's output and decision mix, busiest this week first.
 *
 * Counted over FINAL passes, the only ones that move a status. A reviewer is keyed by email the way the review leaderboard keys them (lib/site/review-store), so a console review and an Ari decision by the same person land on one row; Ari's automated decisions and rows with no address are one "Ari" row. Turnaround is the hand-in's submit time to the decision.
 */
export async function getReviewerMetrics(now: Date = new Date()): Promise<ReviewerMetrics[]> {
	const nowMs = now.getTime()
	const [{ programTimezone }, reviews, claims] = await Promise.all([
		getProgramSettings(),
		db.orm.public.SubmissionReview.where({ pass: ReviewPass.FINAL })
			.select(
				"createdAt",
				"invalidated",
				"invalidatedAt",
				"result",
				"reviewerEmail",
				"reviewerId",
				"reviewerName",
				"submissionId",
			)
			.include("submission", submission =>
				submission.select("createdAt", "phase").include("themeProject", project => project.select("title")),
			)
			.all(),
		db.orm.public.ReviewClaim.where(claim => claim.expiresAt.gt(formatDbTimestamp(now)))
			.where(claim => claim.submission.some(submission => submission.resolvedAt.isNull()))
			.select("reviewerId")
			.all(),
	])

	const reviewerIds = [
		...new Set([...reviews.flatMap(r => (r.reviewerId ? [r.reviewerId] : [])), ...claims.map(c => c.reviewerId)]),
	]
	const users = await loadReviewers(reviewerIds)

	const today = startOfDay(now, programTimezone).getTime()
	const dayIndex = new Map(
		eachDayBetween(calendarDay(new Date(nowMs - 13 * DAY_MS), programTimezone), calendarDay(now, programTimezone)).map(
			(day, i) => [day, i],
		),
	)
	const rows = new Map<string, ReviewerMetrics & { turnarounds: number[] }>()
	const rowFor = (key: string, name: string | null): ReviewerMetrics & { turnarounds: number[] } => {
		const existing = rows.get(key)
		if (existing) {
			if (existing.name === existing.key && name) existing.name = name
			return existing
		}
		const row = {
			automated: key === ANONYMOUS_ARI,
			claims: 0,
			daily: Array.from({ length: dayIndex.size }, () => 0),
			key,
			last7: 0,
			last30: 0,
			lastReviewAt: null,
			medianTurnaroundMs: null,
			mix: { last7: emptyMix(), last30: emptyMix(), today: emptyMix(), total: emptyMix() },
			name: key === ANONYMOUS_ARI ? "Ari (automated)" : (name ?? key),
			reverted: [],
			today: 0,
			total: 0,
			turnarounds: [],
		}
		rows.set(key, row)
		return row
	}

	for (const review of reviews) {
		const user = review.reviewerId ? users.get(review.reviewerId) : undefined
		const row = rowFor(keyOf(user?.email ?? review.reviewerEmail), reviewerName(user) ?? review.reviewerName)
		if (review.invalidated) {
			row.reverted.push({
				at: review.invalidatedAt ? parseDbTimestamp(review.invalidatedAt) : null,
				phase: review.submission?.phase ?? null,
				project: review.submission?.themeProject?.title ?? null,
				submissionId: review.submissionId,
			})
			continue
		}
		const at = parseDbTimestamp(review.createdAt)
		const ms = at.getTime()
		const outcome =
			review.result === ReviewResult.APPROVED
				? "approved"
				: review.result === ReviewResult.RETURNED
					? "returned"
					: "rejected"
		const windows = [
			"total" as const,
			...(ms >= today ? ["today" as const] : []),
			...(ms >= nowMs - 7 * DAY_MS ? ["last7" as const] : []),
			...(ms >= nowMs - 30 * DAY_MS ? ["last30" as const] : []),
		]
		for (const window of windows) {
			row[window] += 1
			row.mix[window][outcome] += 1
		}
		const slot = dayIndex.get(calendarDay(at, programTimezone))
		if (slot !== undefined) row.daily[slot] = (row.daily[slot] ?? 0) + 1
		if (!row.lastReviewAt || at > row.lastReviewAt) row.lastReviewAt = at
		if (review.submission) row.turnarounds.push(ms - parseDbTimestamp(review.submission.createdAt).getTime())
	}

	for (const claim of claims) {
		const user = users.get(claim.reviewerId)
		rowFor(keyOf(user?.email), reviewerName(user)).claims += 1
	}

	return [...rows.values()]
		.map(({ turnarounds, ...row }) => ({
			...row,
			medianTurnaroundMs: median(turnarounds),
			reverted: row.reverted.toSorted((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0)),
		}))
		.toSorted((a, b) => b.last7 - a.last7 || b.total - a.total || a.name.localeCompare(b.name))
}

export interface GoalReviewer {
	key: string
	name: string
	total: number
}

/** A push's checkpoint: the hand-ins that were in the queue at a moment, and how many of them have been decided since. */
export interface ReviewCheckpoint {
	at: Date
	/** Decided, so off the queue. */
	done: number
	endsAt: Date
	/** The last day that counts, `YYYY-MM-DD` in the program timezone, for showing `endsAt` as the day it is. */
	lastDay: string
	phase?: Phase
	/** Still waiting, oldest hand-in first. */
	remaining: { handedInAt: Date; id: string; phase: Phase; project: string }[]
	/** The program timezone, to show `at` in. */
	timeZone: string
	total: number
}

export interface ReviewGoalMetrics {
	checkpoint: ReviewCheckpoint | null
	endsAt: Date
	/** The last day that counts, `YYYY-MM-DD` in the program timezone. */
	lastDay: string
	perReviewer?: number
	/** Busiest first. */
	reviewers: GoalReviewer[]
	reward?: string
	target?: number
	title: string
	total: number
}

/**
 * The review team's progress on each of `REVIEW_PUSHES`, newest first: live final-pass decisions in the push's window, per reviewer, staff left out.
 *
 * A decision taken back and redone counts once, because the taken-back one is invalidated; so does one overturned on a dispute or reopened by an admin. Reviewers are keyed by email as on the leaderboard.
 */
export async function getReviewGoalMetrics(): Promise<ReviewGoalMetrics[]> {
	const { programTimezone } = await getProgramSettings()
	return Promise.all(REVIEW_PUSHES.map(push => pushMetrics(push, programTimezone)))
}

/** The end of a `YYYY-MM-DD` day in the program timezone. */
function dayEnd(day: string, programTimezone: string): Date {
	const [year, month, date] = day.split("-").map(Number)
	return zonedWallTime(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + 1), programTimezone)
}

/**
 * The hand-ins that were open at `at` – handed in by then and not yet resolved by then – on projects that still exist, and which of them are still unresolved. A hand-in decided since counts as done whatever the outcome; one whose decision was later undone (a void or a reopen) is waiting again.
 */
async function checkpointMetrics(
	{ at, lastDay, phase }: NonNullable<ReviewPush["checkpoint"]>,
	programTimezone: string,
): Promise<ReviewCheckpoint> {
	const atText = formatDbTimestamp(at)
	const rows = await db.orm.public.PhaseSubmission.where(submission => submission.createdAt.lte(atText))
		.where(submission => or(submission.resolvedAt.isNull(), submission.resolvedAt.gt(atText)))
		.where(submission => submission.themeProject.some(project => project.deletedAt.isNull()))
		.select("createdAt", "id", "phase", "resolvedAt")
		.include("themeProject", project => project.select("title"))
		.all()
	const set = phase ? rows.filter(row => row.phase === phase) : rows
	const remaining = set
		.filter(row => row.resolvedAt === null)
		.map(row => ({
			handedInAt: parseDbTimestamp(row.createdAt),
			id: row.id,
			phase: row.phase,
			project: row.themeProject?.title || "Untitled project",
		}))
		.toSorted((a, b) => a.handedInAt.getTime() - b.handedInAt.getTime())
	return {
		at,
		done: set.length - remaining.length,
		endsAt: dayEnd(lastDay, programTimezone),
		lastDay,
		phase,
		remaining,
		timeZone: programTimezone,
		total: set.length,
	}
}

async function pushMetrics(
	{ checkpoint, lastDay, perReviewer, reward, start, target, title }: ReviewPush,
	programTimezone: string,
): Promise<ReviewGoalMetrics> {
	const endsAt = dayEnd(lastDay, programTimezone)

	const reviews = await db.orm.public.SubmissionReview.where({ invalidated: false, pass: ReviewPass.FINAL })
		.where(review => review.createdAt.gte(formatDbTimestamp(start)))
		.where(review => review.createdAt.lt(formatDbTimestamp(endsAt)))
		.select("createdAt", "reviewerEmail", "reviewerId", "reviewerName")
		.all()
	const reviewerIds = [...new Set(reviews.flatMap(r => (r.reviewerId ? [r.reviewerId] : [])))]
	const users = await loadReviewers(reviewerIds)
	const byReviewer = new Map<string, { name: string; total: number }>()
	for (const review of reviews) {
		const user = review.reviewerId ? users.get(review.reviewerId) : undefined
		const key = keyOf(user?.email ?? review.reviewerEmail)
		if (key === ANONYMOUS_ARI || key.endsWith(STAFF_EMAIL_DOMAIN)) continue
		const row = byReviewer.get(key) ?? { name: reviewerName(user) ?? review.reviewerName ?? key, total: 0 }
		row.total += 1
		byReviewer.set(key, row)
	}

	const reviewers = [...byReviewer.entries()]
		.map(([key, row]) => ({ key, ...row }))
		.toSorted((a, b) => b.total - a.total || a.name.localeCompare(b.name))

	return {
		checkpoint: checkpoint ? await checkpointMetrics(checkpoint, programTimezone) : null,
		endsAt,
		lastDay,
		perReviewer,
		reviewers,
		reward,
		target,
		title,
		total: reviewers.reduce((n, r) => n + r.total, 0),
	}
}
