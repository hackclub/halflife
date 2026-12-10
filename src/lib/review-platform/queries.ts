import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { appBaseUrl, projectUrl } from "@/lib/app-url"
import { listBom } from "@/lib/bom"
import { STARTER_PROJECTS } from "@/lib/config/onboarding"
import { projectDisplayTitle, scheduleForWeek, themeLabel, WARMUP_THEME } from "@/lib/config/program"
import { TIERS } from "@/lib/config/tiers"
import { displayName } from "@/lib/display-name"
import { HoursSource, Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { getHoursBreakdown } from "@/lib/hours"
import { lapseTimelapseUrl } from "@/lib/lapse"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { carriedProjectDeflation } from "@/lib/review-hours"
import { approvalStamp, type JustificationContext, justificationSignOff } from "@/lib/review-platform/justification"
import { renderReviewMarkdown } from "@/lib/review-platform/markdown"
import type { QueueFacets, QueueFilters } from "@/lib/review-platform/queue-filters"
import { resubmissionIds, roundCondition, searchCondition } from "@/lib/review-platform/queue-search"
import { reviewRepoFrom } from "@/lib/review-platform/repo"
import type {
	ReviewDetail,
	ReviewDispute,
	ReviewEntry,
	ReviewFacets,
	ReviewHistoryItem,
	ReviewQueue,
	ReviewRow,
	ReviewStatus,
	ReviewViewer,
} from "@/lib/review-platform/types"
import { telescreenForReview } from "@/lib/telescreen"
import { DAY_MS, formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * The read side of the review platform – the queue and the review screen, in the shape the Fabricate review UI expects.
 *
 * Nothing here writes. Every decision, claim and hours change goes through the routes the console already uses (`/api/review/*`, `/api/admin/*`), so the platform cannot drift from the rules those enforce: nobody reviews their own work, a reviewer cannot raise a tier past the request, and so on.
 */

const PAGE_SIZE = 50

const STATUSES: readonly ReviewStatus[] = Object.freeze(["pending", "approved", "returned", "rejected"])

const RESULT_FOR: { [_ in Exclude<ReviewStatus, "pending">]: ReviewResult } = Object.freeze({
	approved: ReviewResult.APPROVED,
	rejected: ReviewResult.REJECTED,
	returned: ReviewResult.RETURNED,
})

export const isReviewStatus = (value: string | undefined): value is ReviewStatus =>
	STATUSES.some(status => status === value)

/** A submission's state in the platform's four words. */
function statusOf(resolvedResult: ReviewResult | null): ReviewStatus {
	if (resolvedResult === ReviewResult.APPROVED) return "approved"
	if (resolvedResult === ReviewResult.RETURNED) return "returned"
	if (resolvedResult === ReviewResult.REJECTED) return "rejected"
	return "pending"
}

const ageDays = (submittedAt: Date, until: Date): number =>
	Math.max(0, Math.floor((until.getTime() - submittedAt.getTime()) / DAY_MS))

const shortDate = (date: Date): string =>
	date.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" })

const roundHours = (hours: number): number => Math.round(hours * 10) / 10

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Who made a decision, as a name the viewer may see.
 *
 * Ari decisions carry no Half Life user and store the Ari reviewer's address as their name – often a personal one. A reviewer gets the work, not the person, so an address is shown only to the roles that see contact details, and reads as Ari for everyone else.
 */
function deciderName(
	review: {
		reviewer: { displayName: string | null; name: string | null } | null
		reviewerId: string | null
		reviewerName: string | null
	},
	viewer: ReviewViewer,
): string {
	const named = displayName(review.reviewer)
	if (named) return named
	const stored = review.reviewerName?.trim()
	if (!stored) return review.reviewerId ? "–" : "Ari"
	if (EMAIL.test(stored)) return viewer.seesEmail ? stored : review.reviewerId ? "A reviewer" : "Ari"
	return stored
}

/** Claimed journal hours per (project, phase), for a page of rows in one grouped query. */
async function claimedHoursFor(pairs: { phase: Phase; themeProjectId: string }[]): Promise<Map<string, number>> {
	const projectIds = [...new Set(pairs.map(pair => pair.themeProjectId))]
	if (projectIds.length === 0) return new Map()
	const rows = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProjectId.in(projectIds))
		.groupBy("themeProjectId", "phase")
		.aggregate(group => ({ total: group.sum("hoursClaimed") }))
	return new Map(rows.map(row => [`${row.themeProjectId}:${row.phase}`, row.total ?? 0]))
}

/** The newest standing decision's reviewer for each resolved submission, by name. Ari decisions carry no Half Life user, so they read as Ari. */
async function deciderNames(submissionIds: string[], viewer: ReviewViewer): Promise<Map<string, string>> {
	if (submissionIds.length === 0) return new Map()
	const reviews = await db.orm.public.SubmissionReview.where({ invalidated: false })
		.where(review => review.submissionId.in(submissionIds))
		.select("submissionId", "reviewerName", "reviewerId", "createdAt")
		.include("reviewer", reviewer => reviewer.select("displayName", "name"))
		.orderBy(review => review.createdAt.asc())
		.all()
	const names = new Map<string, string>()
	for (const review of reviews) names.set(review.submissionId, deciderName(review, viewer))
	return names
}

/** The projects among these with a standing reviewer flag (see `ReviewNote`), which the queue shows as flagged. */
async function flaggedProjects(projectIds: string[]): Promise<Set<string>> {
	if (projectIds.length === 0) return new Set()
	const flags = await db.orm.public.ReviewNote.where({ clearedAt: null, flag: true })
		.where(note => note.themeProjectId.in(projectIds))
		.select("themeProjectId")
		.all()
	return new Set(flags.flatMap(flag => (flag.themeProjectId ? [flag.themeProjectId] : [])))
}

interface RowSource {
	claim: { expiresAt: string; reviewer: { displayName: string | null; id: string; name: string | null } | null } | null
	createdAt: string
	id: string
	phase: Phase
	resolvedAt: string | null
	resolvedResult: ReviewResult | null
	themeProject: {
		id: string
		requestedTier: number | null
		theme: Parameters<typeof themeLabel>[0]
		tier: number | null
		title: string
		user: { displayName: string | null; fraudFlagged: boolean; id: string; name: string | null } | null
	} | null
}

async function toRows(
	rows: RowSource[],
	viewer: ReviewViewer,
	opts: { resubmissions?: Set<string> } = {},
): Promise<ReviewRow[]> {
	const now = new Date()
	const [hours, deciders, flagged] = await Promise.all([
		claimedHoursFor(
			rows.flatMap(row => (row.themeProject ? [{ phase: row.phase, themeProjectId: row.themeProject.id }] : [])),
		),
		deciderNames(
			rows.filter(row => row.resolvedAt).map(row => row.id),
			viewer,
		),
		flaggedProjects([...new Set(rows.flatMap(row => (row.themeProject ? [row.themeProject.id] : [])))]),
	])
	return rows.flatMap(row => {
		const project = row.themeProject
		const maker = project?.user
		if (!project || !maker) return []
		const submittedAt = parseDbTimestamp(row.createdAt)
		const status = statusOf(row.resolvedResult)
		const expiresAt = row.claim ? parseDbTimestamp(row.claim.expiresAt) : null
		const claimLive = status === "pending" && expiresAt !== null && expiresAt > now
		return [
			{
				ageDays: ageDays(submittedAt, now),
				claimExpiresAt: claimLive && expiresAt !== null ? expiresAt.toISOString() : null,
				flagged: (viewer.seesRiskFlags && maker.fraudFlagged) || flagged.has(project.id),
				hoursClaimed: roundHours(hours.get(`${project.id}:${row.phase}`) ?? 0),
				id: row.id,
				kind: row.phase === Phase.DESIGN ? "design" : "build",
				makerId: maker.id,
				makerName: displayName(maker, "A maker"),
				projectId: project.id,
				projectName: projectDisplayTitle(project),
				requestedTier: project.requestedTier,
				resubmission: opts.resubmissions?.has(row.id) ?? false,
				reviewerName: claimLive ? displayName(row.claim?.reviewer, "A reviewer") : (deciders.get(row.id) ?? null),
				status,
				submittedAt: shortDate(submittedAt),
				themeLabel: themeLabel(project.theme),
				tier: status === "approved" && row.phase === Phase.DESIGN ? project.tier : null,
			} satisfies ReviewRow,
		]
	})
}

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

/** Submissions with the claim, project and maker a row needs, loaded in the same query. */
const submissionRows = () =>
	db.orm.public.PhaseSubmission.include("claim", claim =>
		claim.select("expiresAt").include("reviewer", reviewer => reviewer.select("displayName", "id", "name")),
	).include("themeProject", project =>
		project
			.select("id", "requestedTier", "theme", "tier", "title")
			.include("user", user => user.select("displayName", "fraudFlagged", "id", "name")),
	)

/** A program week as the queue names it: the warm-up, or the theme and phase scheduled for it. */
export function weekLabel(week: number): string {
	if (week === 0) return WARMUP_THEME.label
	const schedule = scheduleForWeek(week)
	if (!schedule) return `Week ${week}`
	return `Week ${week} · ${themeLabel(schedule.theme.id)} ${schedule.phase === Phase.DESIGN ? "design" : "build"}`
}

interface FacetRow {
	starter: string | null
	tier: number | null
	week: number | null
}

function starterMatches(filter: string, starter: string | null): boolean {
	if (filter === "") return true
	if (filter === "any") return starter !== null
	if (filter === "none") return starter === null
	return starter === filter
}

/** Whether a row passes every facet but `skip`, which is the one whose picker is being counted. */
const facetMatches = (row: FacetRow, facets: QueueFacets, skip: keyof QueueFacets): boolean =>
	(skip === "week" || facets.week === null || row.week === facets.week)
	&& (skip === "tier" || facets.tier === null || row.tier === facets.tier)
	&& (skip === "starter" || starterMatches(facets.starter, row.starter))

function countBy<K>(rows: FacetRow[], key: (row: FacetRow) => K | null): Map<K, number> {
	const counts = new Map<K, number>()
	for (const row of rows) {
		const value = key(row)
		if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
	}
	return counts
}

const keep = (count: number, value: string, chosen: string): boolean => count > 0 || value === chosen

const numbered = (counts: Map<number, number>, chosen: number | null, label: (value: number) => string) => {
	if (chosen !== null && !counts.has(chosen)) counts.set(chosen, 0)
	return [...counts]
		.toSorted(([a], [b]) => a - b)
		.map(([value, count]) => ({ count, label: label(value), value: String(value) }))
}

/**
 * The options each picker offers, counted over the current tab under every other filter, so an option's number is what choosing it would list.
 *
 * An option with nothing in it is left out unless it is the one chosen, which stays so the picker can still show it and switch back.
 */
function facetOptions(rows: FacetRow[], facets: QueueFacets): ReviewFacets {
	const weekCounts = countBy(
		rows.filter(row => facetMatches(row, facets, "week")),
		row => row.week,
	)
	const tierCounts = countBy(
		rows.filter(row => facetMatches(row, facets, "tier")),
		row => row.tier,
	)
	const starterRows = rows.filter(row => facetMatches(row, facets, "starter"))
	const starterCounts = countBy(starterRows, row => row.starter)
	const ownIdea = starterRows.filter(row => row.starter === null).length
	return {
		starters: [
			{ count: starterRows.length - ownIdea, label: "any starter", value: "any" },
			...STARTER_PROJECTS.map(starter => ({
				count: starterCounts.get(starter.id) ?? 0,
				label: starter.title,
				value: starter.id,
			})),
			{ count: ownIdea, label: "own idea", value: "none" },
		].filter(option => keep(option.count, option.value, facets.starter)),
		tiers: numbered(tierCounts, facets.tier, tier => `Tier ${tier}`),
		weeks: numbered(weekCounts, facets.week, weekLabel),
	}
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
}): Promise<ReviewQueue> {
	const { facets, viewer } = opts
	const live = formatDbTimestamp(new Date())
	const phase = opts.kind === "" ? null : opts.kind === "design" ? Phase.DESIGN : Phase.BUILD
	const everything: QueueFacets = { starter: "", tier: null, week: null }
	const resubs = opts.round ? await resubmissionIds() : []

	// One filter for the page and for every tab's count, so a count can never disagree with the list it labels.
	const scoped = (status: ReviewStatus, narrow: QueueFacets = facets) =>
		db.orm.public.PhaseSubmission.where(submission => {
			const conditions = [
				// Your own work is never yours to act on, so it is left out of every list here, decided ones included – the review screen refuses it anyway.
				submission.themeProject.some(project => {
					const projectConditions = [project.deletedAt.isNull(), project.userId.neq(viewer.id)]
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
			.select("scheduledWeek")
			.include("themeProject", project => project.select("requestedTier", "starterProjectId", "tier"))
			.all(),
		...STATUSES.map(status => scoped(status).aggregate(a => ({ count: a.count() }))),
	])
	const facetRows: FacetRow[] = facetSource.map(row => ({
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
	}
}

/** The oldest pending submission after this one that the viewer could pick up next, within the queue filters they started from. */
async function nextPending(
	viewer: ReviewViewer,
	after: { createdAt: string; id: string },
	filters: QueueFilters | null,
): Promise<string | null> {
	const live = formatDbTimestamp(new Date())
	const resubs = filters?.round ? await resubmissionIds() : []
	const next = await db.orm.public.PhaseSubmission.where({ resolvedAt: null })
		.where(submission => {
			const conditions = [
				submission.themeProject.some(project => {
					const projectConditions = [project.deletedAt.isNull(), project.userId.neq(viewer.id)]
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

/** The timelapse links a reviewer can open: on Lapse by id, or at the playback URL a row without one carries. */
function timelapseLinks(timelapses: { externalId: string | null; playbackUrl: string | null }[]): string[] {
	return timelapses.flatMap(t => {
		if (t.externalId) return [lapseTimelapseUrl(t.externalId)]
		return t.playbackUrl ? [t.playbackUrl] : []
	})
}

/**
 * What the decision panel composes an approval's justification from (see lib/review-platform/justification).
 *
 * The links are absolute because the text leaves Half Life: it is read in the unified database by people who have never opened the platform. With no public origin they are empty rather than starting at `/`.
 */
function justificationContext(opts: {
	hackatimeId: string | null
	hackatimeProjects: string[]
	kind: "design" | "build"
	projectId: string
	repoLink: string | null
	submittedAt: Date
	theme: string
	timeZone: string
	title: string
	viewer: ReviewViewer
}): JustificationContext {
	const base = appBaseUrl()
	return {
		hackatimeId: opts.hackatimeId,
		hackatimeProjects: opts.hackatimeProjects,
		intro: `This is the ${opts.kind} submission of ${opts.title} for Half Life (${opts.theme}). Submitted ${approvalStamp(opts.submittedAt, opts.timeZone)}.`,
		journalingUrl: base ? `${base}/docs/journalling` : "",
		projectUrl: projectUrl(opts.projectId),
		repoLink: opts.repoLink,
		signOff: justificationSignOff(opts.viewer.displayName),
		submittingUrl: base ? `${base}/docs/submitting` : "",
		timeZone: opts.timeZone,
	}
}

export async function getReviewDetail(
	submissionId: string,
	viewer: ReviewViewer,
	filters: QueueFilters | null = null,
): Promise<ReviewDetail | null> {
	const row = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("claim", claim => claim.include("reviewer", reviewer => reviewer.select("displayName", "id", "name")))
		.include("dispute", disp =>
			disp.include("messages", messages =>
				messages
					.include("author", author => author.select("displayName", "name"))
					.orderBy(message => message.createdAt.asc()),
			),
		)
		.include("reviews", reviews =>
			reviews
				.include("reviewer", reviewer => reviewer.select("displayName", "name"))
				.orderBy(review => review.createdAt.desc()),
		)
		.include("themeProject", proj =>
			proj.include("user", user =>
				user.select(
					"displayName",
					"email",
					"fraudFlagged",
					"hackatimeUserId",
					"id",
					"name",
					"slackId",
					"verificationStatus",
				),
			),
		)
		.first()
	const project = row?.themeProject
	const maker = project?.user
	if (!row || !project || !maker || project.deletedAt) return null
	// Your own work is not reviewable by you, so it is not visible here either – the same null the console returns, which does not confirm that the submission exists.
	if (project.userId === viewer.id) return null

	const [
		breakdown,
		sessions,
		history,
		makerSubmissions,
		bom,
		next,
		links,
		settings,
		notes,
		lastDecision,
		telescreen,
		resolver,
	] = await Promise.all([
		getHoursBreakdown(row.themeProjectId, row.phase, { live: false }),
		db.orm.public.WorkSession.where({ deletedAt: null, phase: row.phase, themeProjectId: row.themeProjectId })
			.include("media", media => media.orderBy(m => m.sortOrder.asc()))
			.include("timelapses")
			.orderBy(session => session.createdAt.asc())
			.all(),
		db.orm.public.PhaseSubmission.where({ themeProjectId: row.themeProjectId })
			.where(submission => submission.id.neq(row.id))
			.include("reviews", reviews =>
				reviews
					.where({ invalidated: false })
					.include("reviewer", reviewer => reviewer.select("displayName", "name"))
					.orderBy(review => review.createdAt.desc()),
			)
			.orderBy(submission => submission.createdAt.desc())
			.all(),
		submissionRows()
			.where(submission =>
				submission.themeProject.some(other => and(other.userId.eq(maker.id), other.deletedAt.isNull())),
			)
			.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult", "themeProjectId")
			.orderBy(submission => submission.createdAt.desc())
			.limit(30)
			.all(),
		listBom(row.themeProjectId),
		row.resolvedAt ? Promise.resolve(null) : nextPending(viewer, row, filters),
		db.orm.public.HackatimeLink.where({ phase: row.phase, themeProjectId: row.themeProjectId })
			.select("hackatimeProject")
			.all(),
		getProgramSettings(),
		// Every note is about the project, whichever ship it was written from. A cleared flag is only a record.
		db.orm.public.ReviewNote.where({ clearedAt: null, themeProjectId: project.id })
			.include("author", author => author.select("displayName", "name"))
			.orderBy(note => note.createdAt.asc())
			.all(),
		// The viewer's own most recent decision, for the header's way back to it.
		db.orm.public.SubmissionReview.where({ invalidated: false, reviewerId: viewer.id })
			.orderBy(review => review.createdAt.desc())
			.select("submissionId")
			.first(),
		telescreenForReview(row.themeProjectId),
		// Who closed the dispute, fetched by the id on its row (the model has no resolver relation), so the closed line can name them.
		row.dispute?.resolvedById
			? db.orm.public.User.whereUnique({ id: row.dispute.resolvedById }).select("displayName", "id", "name").first()
			: Promise.resolve(null),
	])

	const now = new Date()
	const submittedAt = parseDbTimestamp(row.createdAt)
	const status = statusOf(row.resolvedResult)
	const claimExpires = row.claim ? parseDbTimestamp(row.claim.expiresAt) : null
	const claimLive = status === "pending" && claimExpires !== null && claimExpires > now
	const standing = row.reviews.find(review => !review.invalidated) ?? null
	const phaseStatus = statusFor(project, row.phase)
	// An approval the console held for T2 is still `in_review`: its reviewer can change it or adjust its hours until T2 applies it.
	const heldApproval = status === "approved" && phaseStatus === PhaseStatus.in_review
	// The same conditions `takeBackDecision` enforces, so the button shows only where it would work.
	const canTakeBack =
		standing !== null
		&& (standing.reviewerId === viewer.id || viewer.canOverride)
		&& standing.unifiedApprovedAt === null
		&& (heldApproval
			|| phaseStatus
				=== (status === "approved"
					? PhaseStatus.approved
					: status === "rejected"
						? PhaseStatus.rejected
						: PhaseStatus.update_requested))
		&& !history.some(other => other.phase === row.phase && other.createdAt > row.createdAt)
	const canAdjustHours =
		viewer.canReviewHours
		&& status === "approved"
		&& (phaseStatus === PhaseStatus.approved || heldApproval)
		&& standing?.reviewerId === viewer.id
		&& standing.unifiedApprovedAt === null
		&& (standing.hoursOverride === null || standing.projectHours !== null)
		&& !history.some(other => other.phase === row.phase && other.createdAt > row.createdAt)

	const carriedDeflation =
		status === "pending" ? await carriedProjectDeflation(row.themeProjectId, row.phase, sessions) : null

	const entries: ReviewEntry[] = sessions.map(session => {
		const images = session.media.flatMap(m => {
			const url = publicUrlFor(m.objectKey)
			return url ? [url] : []
		})
		return {
			approvedSeconds: session.hoursApproved === null ? null : Math.round(session.hoursApproved * 3600),
			bodyHtml: renderReviewMarkdown(session.content ?? ""),
			// A Hackatime-tracked entry's time arrives through its link, so it counts for nothing here and is shown as evidence only.
			countsHours: session.hoursSource !== HoursSource.HACKATIME_TRACKED,
			date: session.effectiveDate ?? row.createdAt.slice(0, 10),
			id: session.id,
			imageUrls: images,
			reviewerNote: session.reviewComments,
			secondsSpent: Math.round(session.hoursClaimed * 3600),
			timelapseSeconds: session.timelapses.reduce((sum, t) => sum + (t.coveredSeconds ?? t.runtimeSeconds ?? 0), 0),
			timelapseUrls: timelapseLinks(session.timelapses),
			// Most entries' titles are the opening of their own body, which would print the same sentence twice; those read by date instead, as Fabricate's untitled entries do.
			// A title that is an image line is never a real one: it was cut from the body at 200 characters, and the body's image URLs have since been rewritten, so it no longer matches the body either.
			title:
				session.title.trimStart().startsWith("![")
				|| (session.content ?? "").trimStart().startsWith(session.title.trim())
					? ""
					: session.title,
		}
	})

	const earlier: ReviewHistoryItem[] = history.map(submission => {
		const review = submission.reviews[0] ?? null
		return {
			feedback: review?.feedback ?? null,
			id: submission.id,
			kind: submission.phase === Phase.DESIGN ? "design" : "build",
			reason: viewer.seesRiskFlags ? (review?.reason ?? null) : null,
			reviewedAt: submission.resolvedAt ? shortDate(parseDbTimestamp(submission.resolvedAt)) : null,
			reviewerName: review ? deciderName(review, viewer) : null,
			status: statusOf(submission.resolvedResult),
			submittedAt: shortDate(parseDbTimestamp(submission.createdAt)),
			tier: review?.tierOverride ?? review?.frozenTier ?? null,
		}
	})

	const dispute: ReviewDispute | null = row.dispute
		? {
				createdAt: parseDbTimestamp(row.dispute.createdAt).toISOString(),
				id: row.dispute.id,
				messages: row.dispute.messages.map(message => ({
					at: parseDbTimestamp(message.createdAt).toISOString(),
					author: displayName(message.author, message.fromReviewer ? "A reviewer" : "The maker"),
					authorId: message.authorId,
					body: message.body,
					fromReviewer: message.fromReviewer,
					id: message.id,
				})),
				note: row.dispute.note,
				outcome: row.dispute.outcome,
				resolvedAt: row.dispute.resolvedAt ? parseDbTimestamp(row.dispute.resolvedAt).toISOString() : null,
				resolvedById: row.dispute.resolvedById,
				resolvedByName: resolver ? displayName(resolver, "A reviewer") : null,
			}
		: null

	const attachments = (row.attachmentKeys ?? []).flatMap(key => {
		const url = key ? publicUrlFor(key) : null
		return url ? [url] : []
	})
	const cover = publicUrlFor(project.coverImageKey)
	// A build's demo video rides on the hand-in itself, among the gallery's media like a session clip.
	const demo = row.phase === Phase.BUILD ? publicUrlFor(row.demoVideoKey ?? null) : null

	return {
		bom,
		bomTaxShippingUsd: project.bomTaxShippingUsd ?? 0,
		breakdown,
		dispute,
		entries,
		history: earlier,
		justification: justificationContext({
			hackatimeId: maker.hackatimeUserId,
			hackatimeProjects: links.map(link => link.hackatimeProject),
			kind: row.phase === Phase.DESIGN ? "design" : "build",
			projectId: project.id,
			repoLink: project.githubRepo,
			submittedAt,
			theme: themeLabel(project.theme),
			timeZone: settings.programTimezone,
			title: projectDisplayTitle(project),
			viewer,
		}),
		lastDecisionId: lastDecision && lastDecision.submissionId !== row.id ? lastDecision.submissionId : null,
		maker: {
			email: viewer.seesEmail ? maker.email : null,
			fraudFlagged: viewer.seesRiskFlags ? maker.fraudFlagged : false,
			hasTelescreen: maker.slackId !== null,
			id: maker.id,
			name: displayName(maker, "A maker"),
			// The Slack id itself only travels with the roles that may see the email, as in the console's review
			// detail; everyone else gets the `hasTelescreen` boolean and the server-side telescreen redirect.
			slackId: viewer.seesEmail ? maker.slackId : null,
			verificationStatus: viewer.seesRiskFlags ? maker.verificationStatus : null,
		},
		makerShips: (await toRows(makerSubmissions, viewer)).filter(other => other.id !== row.id),
		nextId: next,
		notes: notes.map(note => ({
			at: shortDate(parseDbTimestamp(note.createdAt)),
			author: displayName(note.author, "A reviewer"),
			authorId: note.authorId,
			body: note.body,
			flag: note.flag,
			id: note.id,
		})),
		project: {
			description: project.description,
			githubRepo: reviewRepoFrom(project.githubRepo),
			id: project.id,
			phaseStatus,
			repoLink: project.githubRepo,
			requestedTier: project.requestedTier,
			theme: themeLabel(project.theme),
			themeKey: project.theme,
			tier: project.tier,
			title: projectDisplayTitle(project),
		},
		ship: {
			ageDays: ageDays(submittedAt, now),
			canAdjustHours,
			canTakeBack,
			carriedDeflation,
			changesSinceLast: row.changesSinceLast,
			claimExpiresAt: claimLive && claimExpires !== null ? claimExpires.toISOString() : null,
			claimedByViewer: claimLive && row.claim?.reviewerId === viewer.id,
			claimerName: claimLive ? displayName(row.claim?.reviewer, "Another reviewer") : null,
			decision: standing
				? {
						deflationReason: standing.deflationReason,
						feedback: standing.feedback,
						grantUsd: standing.grantUsdOverride ?? standing.frozenGrantUsd,
						hours: standing.hoursOverride ?? standing.frozenApprovedHours,
						justification: standing.justification,
						projectHours: standing.projectHours,
						reason: viewer.seesRiskFlags ? standing.reason : null,
						reviewedAt: shortDate(parseDbTimestamp(standing.createdAt)),
						reviewedAtMs: parseDbTimestamp(standing.createdAt).getTime(),
						reviewerId: standing.reviewerId,
						reviewerName: deciderName(standing, viewer),
						technicalFeatures: standing.technicalFeatures,
						tier: standing.tierOverride ?? standing.frozenTier,
						unified:
							standing.reviewerId === null
								? null
								: {
										reviewId: standing.id,
										sentAt: standing.unifiedApprovedAt ? shortDate(parseDbTimestamp(standing.unifiedApprovedAt)) : null,
									},
					}
				: null,
			extraNotes: row.extraNotes,
			failureHowToFix: row.failureHowToFix,
			failureWhatBroke: row.failureWhatBroke,
			fundingCapUsd: row.fundingCapUsd,
			fundingDeclined: row.fundingDeclined,
			id: row.id,
			imageUrls: [...(cover ? [cover] : []), ...(demo ? [demo] : []), ...attachments],
			kind: row.phase === Phase.DESIGN ? "design" : "build",
			notes: row.notes,
			onTime: row.onTime,
			partialFundingAccepted: row.partialFundingAccepted,
			requestedBomUsd: row.requestedBomUsd,
			resubmission: history.some(other => other.phase === row.phase && other.createdAt < row.createdAt),
			// The phase can be "approved" on the project while this row is a stale earlier hand-in, so decisions follow the project's own state, not just the row's.
			reviewable: status === "pending" && phaseStatus === PhaseStatus.in_review,
			status,
			submittedAt: shortDate(submittedAt),
			submittedInWeek: row.submittedInWeek,
		},
		telescreen,
		tiers: TIERS.map(tier => ({ estimate: tier.estimate, grantUsd: tier.grantUsd, id: tier.id, name: tier.name })),
	}
}
