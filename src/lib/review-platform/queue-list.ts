import "server-only"
import { and, type Condition, or } from "@prisma/orm-postgres/orm-client"
import type { Contract } from "@/app/generated/prisma8/contract.d"
import { FIRST_REVIEW_TARGET_DAYS } from "@/lib/config/review-goal"
import { Phase, ReviewResult } from "@/lib/enums"
import db from "@/lib/prisma8"
import { type FacetRow, facetOptions, queueWaits } from "@/lib/review-platform/queue-facets"
import type { QueueFacets, QueueFilters } from "@/lib/review-platform/queue-filters"
import { resubmissionIds, roundCondition, searchCondition } from "@/lib/review-platform/queue-search"
import { toRows } from "@/lib/review-platform/review-rows"
import type { ReviewQueue, ReviewStatus, ReviewViewer } from "@/lib/review-platform/types"
import { DAY_MS, formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

const PAGE_SIZE = 50

const STATUSES: readonly ReviewStatus[] = Object.freeze(["pending", "approved", "returned", "rejected"])

const RESULT_FOR: { [_ in Exclude<ReviewStatus, "pending">]: ReviewResult } = Object.freeze({
	approved: ReviewResult.APPROVED,
	rejected: ReviewResult.REJECTED,
	returned: ReviewResult.RETURNED,
})

export const isReviewStatus = (value: string | undefined): value is ReviewStatus =>
	STATUSES.some(status => status === value)

/** Which of these submissions follow an earlier hand-in of the same (project, phase). */
async function resubmissionsAmong(
	rows: { createdAt: string; id: string; phase: Phase; themeProjectId: string }[],
): Promise<Set<string>> {
	const projectIds = [...new Set(rows.map(row => row.themeProjectId))]
	if (projectIds.length === 0) return new Set()
	const all = await db.orm.public.PhaseSubmission.where(submission => submission.themeProjectId.in(projectIds))
		.select("createdAt", "id", "phase", "themeProjectId")
		.all()
	const earliest = new Map<string, string>()
	for (const submission of all) {
		const key = `${submission.themeProjectId}:${submission.phase}`
		const seen = earliest.get(key)
		if (!seen || submission.createdAt < seen) earliest.set(key, submission.createdAt)
	}
	return new Set(
		rows
			.filter(row => (earliest.get(`${row.themeProjectId}:${row.phase}`) ?? row.createdAt) < row.createdAt)
			.map(row => row.id),
	)
}

export async function getQueue(opts: {
	cursor?: string
	facets: QueueFacets
	flagged: QueueFilters["flagged"]
	kind: "" | "design" | "build"
	mine: boolean
	q: string
	round: QueueFilters["round"]
	status: ReviewStatus
	viewer: ReviewViewer
	waiting: QueueFilters["waiting"]
}): Promise<ReviewQueue> {
	const { facets, viewer } = opts
	const now = new Date()
	const live = formatDbTimestamp(now)
	// The waiting facet's cut-off: seven days (the age the queue's own tone already calls bad), or the first-review target when 14d was picked.
	const waitingCutoff = formatDbTimestamp(
		new Date(now.getTime() - (opts.waiting === "14d" ? FIRST_REVIEW_TARGET_DAYS : 7) * DAY_MS),
	)
	const phase = opts.kind === "" ? null : opts.kind === "design" ? Phase.DESIGN : Phase.BUILD
	const everything: QueueFacets = { starter: "", tier: null, week: null }
	const resubs = opts.round ? await resubmissionIds() : []

	// One filter for the page and for every tab's count, so a count can never disagree with the list it labels.
	const scoped = (status: ReviewStatus, narrow: QueueFacets = facets) =>
		db.orm.public.PhaseSubmission.where(submission => {
			const conditions: Condition<Contract>[] = [
				// Your own work is never yours to act on, so it is left out of every list here, decided ones included – the review screen refuses it anyway.
				submission.themeProject.some(project => {
					const projectConditions: Condition<Contract>[] = [project.deletedAt.isNull(), project.userId.neq(viewer.id)]
					const { starter, tier } = narrow
					if (tier !== null)
						projectConditions.push(
							or(project.tier.eq(tier), and(project.tier.isNull(), project.requestedTier.eq(tier))),
						)
					if (starter === "any") projectConditions.push(project.starterProjectId.isNotNull())
					else if (starter === "none") projectConditions.push(project.starterProjectId.isNull())
					else if (starter) projectConditions.push(project.starterProjectId.eq(starter))
					if (opts.flagged) {
						// Matches the queue's flagged tag: a standing reviewer flag, or a fraud-flagged maker for those who see risk flags.
						const flag = project.reviewNotes.some(note => and(note.flag.eq(true), note.clearedAt.isNull()))
						const fraud = project.user.some(maker => maker.fraudFlagged.eq(true))
						const flagged = viewer.seesRiskFlags ? or(flag, fraud) : flag
						projectConditions.push(
							opts.flagged === "yes"
								? flagged
								: and(
										project.reviewNotes.none(note => and(note.flag.eq(true), note.clearedAt.isNull())),
										...(viewer.seesRiskFlags ? [project.user.some(maker => maker.fraudFlagged.eq(false))] : []),
									),
						)
					}
					return and(...projectConditions)
				}),
				status === "pending" ? submission.resolvedAt.isNull() : submission.resolvedResult.eq(RESULT_FOR[status]),
			]
			if (phase) conditions.push(submission.phase.eq(phase))
			if (opts.waiting) conditions.push(submission.createdAt.lte(waitingCutoff))
			if (narrow.week !== null) conditions.push(submission.scheduledWeek.eq(narrow.week))
			const search = searchCondition(submission, opts.q, viewer)
			if (search) conditions.push(search)
			const round = roundCondition(submission, opts.round, resubs)
			if (round) conditions.push(round)
			if (opts.mine)
				conditions.push(submission.claim.some(claim => and(claim.reviewerId.eq(viewer.id), claim.expiresAt.gt(live))))
			return and(...conditions)
		})

	const offset = Math.max(0, Math.trunc(Number(opts.cursor ?? "0")) || 0)
	const filtered = scoped(opts.status)
		.include("claim", claim =>
			claim.select("expiresAt").include("reviewer", reviewer => reviewer.select("displayName", "id", "name")),
		)
		.include("themeProject", project =>
			project
				.select("id", "requestedTier", "theme", "tier", "title")
				.include("user", user => user.select("displayName", "fraudFlagged", "id", "name")),
		)
	// Pending is oldest first, so whoever submitted first is seen first; a decided list is newest decision first, which is what someone checking a recent call is looking for.
	const ordered =
		opts.status === "pending"
			? filtered.orderBy([submission => submission.createdAt.asc(), submission => submission.id.asc()])
			: filtered.orderBy([submission => submission.resolvedAt.desc(), submission => submission.id.desc()])

	const [page, facetSource, ...counts] = await Promise.all([
		ordered
			.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult", "themeProjectId")
			.offset(offset)
			.limit(PAGE_SIZE + 1)
			.all(),
		// The whole tab, three small columns a row: the pickers count it in memory rather than a query per option.
		scoped(opts.status, everything)
			.select("createdAt", "scheduledWeek")
			.include("themeProject", project => project.select("requestedTier", "starterProjectId", "tier"))
			.all(),
		...STATUSES.map(status => scoped(status).aggregate(a => ({ count: a.count() }))),
	])
	const facetRows: FacetRow[] = facetSource.map(row => ({
		createdAt: row.createdAt,
		starter: row.themeProject?.starterProjectId ?? null,
		tier: row.themeProject?.tier ?? row.themeProject?.requestedTier ?? null,
		week: row.scheduledWeek,
	}))

	const rows = page.slice(0, PAGE_SIZE)
	const resubmissions = await resubmissionsAmong(rows)
	return {
		counts: Object.fromEntries(STATUSES.map((status, i) => [status, counts[i]?.count ?? 0])),
		facets: facetOptions(facetRows, facets),
		next: page.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null,
		previous: offset > 0 ? String(Math.max(0, offset - PAGE_SIZE)) : null,
		rows: await toRows(rows, viewer, { resubmissions }),
		waits:
			opts.status === "pending"
				? queueWaits(
						facetRows.flatMap(row => (row.createdAt ? [parseDbTimestamp(row.createdAt).getTime()] : [])),
						now.getTime(),
					)
				: null,
	}
}

/** The oldest pending submission after this one that the viewer could pick up next, within the queue filters they started from. */
export async function nextPending(
	viewer: ReviewViewer,
	after: { createdAt: string; id: string },
	filters: QueueFilters | null,
): Promise<string | null> {
	const live = formatDbTimestamp(new Date())
	const resubs = filters?.round ? await resubmissionIds() : []
	const next = await db.orm.public.PhaseSubmission.where({ resolvedAt: null })
		.where(submission => {
			const conditions: Condition<Contract>[] = [
				submission.themeProject.some(project => {
					const projectConditions: Condition<Contract>[] = [project.deletedAt.isNull(), project.userId.neq(viewer.id)]
					const tier = filters?.tier ?? null
					const starter = filters?.starter ?? ""
					if (tier !== null)
						projectConditions.push(
							or(project.tier.eq(tier), and(project.tier.isNull(), project.requestedTier.eq(tier))),
						)
					if (starter === "any") projectConditions.push(project.starterProjectId.isNotNull())
					else if (starter === "none") projectConditions.push(project.starterProjectId.isNull())
					else if (starter) projectConditions.push(project.starterProjectId.eq(starter))
					if (filters?.flagged) {
						// Matches the queue's flagged tag: a standing reviewer flag, or a fraud-flagged maker for those who see risk flags.
						const flag = project.reviewNotes.some(note => and(note.flag.eq(true), note.clearedAt.isNull()))
						const fraud = project.user.some(maker => maker.fraudFlagged.eq(true))
						const flagged = viewer.seesRiskFlags ? or(flag, fraud) : flag
						projectConditions.push(
							filters.flagged === "yes"
								? flagged
								: and(
										project.reviewNotes.none(note => and(note.flag.eq(true), note.clearedAt.isNull())),
										...(viewer.seesRiskFlags ? [project.user.some(maker => maker.fraudFlagged.eq(false))] : []),
									),
						)
					}
					return and(...projectConditions)
				}),
				submission.id.neq(after.id),
				submission.createdAt.gte(after.createdAt),
			]
			if (filters?.kind) conditions.push(submission.phase.eq(filters.kind === "design" ? Phase.DESIGN : Phase.BUILD))
			if (filters?.waiting)
				conditions.push(
					submission.createdAt.lte(
						formatDbTimestamp(
							new Date(Date.now() - (filters.waiting === "14d" ? FIRST_REVIEW_TARGET_DAYS : 7) * DAY_MS),
						),
					),
				)
			if (filters && filters.week !== null) conditions.push(submission.scheduledWeek.eq(filters.week))
			const search = filters ? searchCondition(submission, filters.q, viewer) : null
			if (search) conditions.push(search)
			const round = filters ? roundCondition(submission, filters.round, resubs) : null
			if (round) conditions.push(round)
			return and(...conditions)
		})
		// Skips work someone else is already in the middle of.
		.where(submission => submission.claim.none(claim => and(claim.reviewerId.neq(viewer.id), claim.expiresAt.gt(live))))
		.select("id")
		.orderBy([submission => submission.createdAt.asc(), submission => submission.id.asc()])
		.first()
	return next?.id ?? null
}
