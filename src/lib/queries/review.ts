import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { avatarUrl } from "@/lib/avatar"
import { type BomLine, listBom } from "@/lib/bom"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewResult, TimelineCommentTargetKind } from "@/lib/enums"
import type { HoursBreakdown } from "@/lib/hours"
import { reviewBreakdown } from "@/lib/hours-decision"
import { pageResult, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp, parseTimestampFields } from "@/lib/time"
import { timelineCommentsFor } from "@/lib/timeline-comments"
import { publicUrlFor } from "@/lib/uploads/r2"

export interface QueueItem {
	claimExpiresAt: Date | null
	claimedBy: { id: string; name: string | null } | null
	/** Whether the claim is still in force. Computed here rather than in a
	 *
	 * *  component, so rendering stays a pure function of its inputs.
	 */
	claimLive: boolean
	id: string
	onTime: boolean
	// Display name only – the queue is open to every REVIEWER, so maker emails must not be scrapable page by page (M6).
	participant: { id: string; name: string | null }
	phase: Phase
	projectTitle: string
	submittedAt: Date
	submittedInWeek: number | null
	themeLabel: string
	themeProjectId: string
	tier: number | null
}

export async function getReviewQueue(opts: {
	/** The signed-in reviewer. Their own submissions are excluded from the queue. */
	reviewerId: string
	phase?: Phase
	cursor?: string
	limit: number
}): Promise<{ items: QueueItem[]; nextCursor: string | null; counts: { design: number; build: number } }> {
	const base = db.orm.public.PhaseSubmission.where({ resolvedAt: null }).where(submission =>
		// Nobody reviews their own work, so it should never show up as something to act on. The decision path refuses it too – this is so the queue counts are honest, not the enforcement.
		submission.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.neq(opts.reviewerId))),
	)
	const filtered = opts.phase ? base.where({ phase: opts.phase }) : base
	const position = readCursor(opts.cursor)
	// Oldest first: a review queue that surfaces the newest work leaves the people who submitted first waiting longest.
	const ordered = filtered.orderBy([submission => submission.createdAt.asc(), submission => submission.id.asc()])
	// The queue is rendered as a page as well as served as an API, so a cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged = position?.at ? ordered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id }) : ordered
	const [rows, design, build] = await Promise.all([
		paged
			.limit(opts.limit + 1)
			.include("claim", claim =>
				claim.select("expiresAt").include("reviewer", reviewer => reviewer.select("displayName", "id", "name")),
			)
			.include("themeProject", project =>
				project
					.select("id", "theme", "tier", "title")
					.include("user", user => user.select("displayName", "id", "name")),
			)
			.all(),
		filtered.where({ phase: Phase.DESIGN }).aggregate(a => ({ count: a.count() })),
		filtered.where({ phase: Phase.BUILD }).aggregate(a => ({ count: a.count() })),
	])

	const page = pageResult(rows, opts.limit, {
		at: row => parseDbTimestamp(row.createdAt),
		column: "createdAt",
		direction: "asc",
	})
	const now = Date.now()

	return {
		counts: { build: build.count, design: design.count },
		// Orphaned rows are skipped and logged: one submission whose project or author vanished must not empty the whole queue.
		items: page.items.flatMap(row => {
			const project = row.themeProject
			if (!project) {
				console.error(`[review-queue] submission ${row.id} has no project; skipped`)
				return []
			}
			const { user } = project
			if (!user) {
				console.error(`[review-queue] submission ${row.id} has no author; skipped`)
				return []
			}
			const reviewer = row.claim?.reviewer ?? null
			if (row.claim && !reviewer) {
				console.error(`[review-queue] submission ${row.id} has a claim with no reviewer; skipped`)
				return []
			}
			const expiresAt = row.claim ? parseDbTimestamp(row.claim.expiresAt) : null
			return [
				{
					claimExpiresAt: expiresAt,
					claimedBy: reviewer ? { id: reviewer.id, name: displayName(reviewer) } : null,
					claimLive: expiresAt !== null && expiresAt.getTime() > now,
					id: row.id,
					onTime: row.onTime,
					participant: { id: user.id, name: displayName(user) },
					phase: row.phase,
					projectTitle: project.title,
					submittedAt: parseDbTimestamp(row.createdAt),
					submittedInWeek: row.submittedInWeek,
					themeLabel: themeLabel(project.theme),
					themeProjectId: project.id,
					tier: project.tier,
				},
			]
		}),
		nextCursor: page.nextCursor,
	}
}

/** The detail page's submission row, with every timestamp column parsed and the include tree loaded. */
const loadSubmissionDetail = (submissionId: string) =>
	db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("claim", claim => claim.include("reviewer", reviewer => reviewer.select("displayName", "id", "name")))
		.include("dispute", dispute =>
			dispute.include("messages", messages =>
				messages
					.include("author", author => author.select("displayName", "id", "image", "name", "slackId"))
					.orderBy(message => message.createdAt.asc()),
			),
		)
		.include("reviews", reviews =>
			reviews
				.include("reviewer", reviewer => reviewer.select("displayName", "id", "image", "name", "slackId"))
				.orderBy(review => review.createdAt.desc()),
		)
		.include("themeProject", project =>
			project.include("user", user =>
				user.select("displayName", "email", "fraudFlagged", "id", "image", "name", "slackId", "verificationStatus"),
			),
		)
		.first()

const loadSessions = (phase: Phase, themeProjectId: string) =>
	db.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
		.include("media")
		.include("timelapses")
		.orderBy(session => session.createdAt.asc())
		.all()

const loadLinks = (phase: Phase, themeProjectId: string) =>
	db.orm.public.HackatimeLink.where({ phase, themeProjectId }).all()

const loadPriorReviews = (themeProjectId: string) =>
	db.orm.public.SubmissionReview.where(review =>
		review.submission.some(submission => submission.themeProjectId.eq(themeProjectId)),
	)
		.include("reviewer", reviewer => reviewer.select("displayName", "id", "image", "name", "slackId"))
		.include("submission", submission => submission.select("createdAt", "id", "phase"))
		.orderBy(review => review.createdAt.desc())
		.limit(20)
		.all()

const loadProjectSubmissions = (themeProjectId: string) =>
	db.orm.public.PhaseSubmission.where({ themeProjectId })
		.orderBy(submission => submission.createdAt.asc())
		.select("createdAt", "id", "phase")
		.all()

type SubmissionRow = NonNullable<Awaited<ReturnType<typeof loadSubmissionDetail>>>
type SessionRow = Awaited<ReturnType<typeof loadSessions>>[number]
type LinkRow = Awaited<ReturnType<typeof loadLinks>>[number]
type PriorReviewRow = Awaited<ReturnType<typeof loadPriorReviews>>[number]
type ProjectSubmissionRow = Awaited<ReturnType<typeof loadProjectSubmissions>>[number]

const parseSessionRow = (row: SessionRow) => {
	const parsed = parseTimestampFields(row, ["createdAt", "deletedAt", "reviewedAt", "updatedAt"])
	return {
		...parsed,
		media: row.media.map(media => {
			const mediaRow = parseTimestampFields(media, ["createdAt"])
			return { ...mediaRow, url: publicUrlFor(media.objectKey) }
		}),
		timelapses: row.timelapses.map(timelapse => parseTimestampFields(timelapse, ["createdAt", "recordedAt"])),
	}
}

const parseLinkRow = (row: LinkRow) =>
	parseTimestampFields(row, ["cachedAt", "createdAt", "overlapFetchedAt", "reviewedAt"])

const parsePriorReviewRow = (row: PriorReviewRow) => {
	const { submission } = row
	if (!submission) throw new Error(`review ${row.id} has no submission`)
	return {
		...parseTimestampFields(row, ["createdAt", "invalidatedAt"]),
		submission: { ...submission, createdAt: parseDbTimestamp(submission.createdAt) },
	}
}

const parseProjectSubmissionRow = (row: ProjectSubmissionRow) => parseTimestampFields(row, ["createdAt"])

const parseSubmissionRow = (row: SubmissionRow) =>
	parseTimestampFields(
		{
			...row,
			claim: row.claim ? parseTimestampFields(row.claim, ["createdAt", "expiresAt"]) : null,
			dispute: row.dispute
				? parseTimestampFields(
						{
							...row.dispute,
							messages: row.dispute.messages.map(message => parseTimestampFields(message, ["createdAt"])),
							resolvedByImage: null as string | null,
							resolvedByName: null as string | null,
						},
						["createdAt", "resolvedAt"],
					)
				: null,
			reviews: row.reviews.map(review => parseTimestampFields(review, ["createdAt", "invalidatedAt"])),
			themeProject: row.themeProject
				? parseTimestampFields(row.themeProject, [
						"approvedHoursAt",
						"buildReviewedAt",
						"createdAt",
						"deletedAt",
						"designApprovedHoursAt",
						"designReviewedAt",
						"grantEmittedAt",
						"namedAt",
						"repoSyncQueuedAt",
						"repoSyncedAt",
						"submissionExtensionUntil",
						"updatedAt",
					])
				: null,
		},
		["ariStatusAt", "ariSyncedAt", "createdAt", "preReviewedAt", "resolvedAt"],
	)

type ParsedSubmission = ReturnType<typeof parseSubmissionRow>
type ParsedProject = NonNullable<ParsedSubmission["themeProject"]>
type ParsedMaker = NonNullable<ParsedProject["user"]>

/**
 * The submission row with everything its review page renders: project, maker, claim, dispute and reviews.
 *
 * `themeProject` and its `user` are non-null here: the loader returns null for a submission without either, so a caller that got a detail has both.
 */
export type SubmissionDetail = Omit<ParsedSubmission, "themeProject"> & {
	themeProject: Omit<ParsedProject, "user"> & { user: ParsedMaker }
}

/** A devlog session with its evidence resolved to URLs for the review page. */
export type ReviewSession = ReturnType<typeof parseSessionRow>

/** A prior decision on any of the project's submissions: who wrote it and which phase it decided. */
export type PriorReview = ReturnType<typeof parsePriorReviewRow>

/** Every hand-in on the project, reviewed or still pending: when it landed and which phase it was for. */
export type ProjectSubmission = ReturnType<typeof parseProjectSubmissionRow>

/** A Hackatime link on the submission's project, with its cache timestamps parsed. */
export type ReviewLink = ReturnType<typeof parseLinkRow>

/** One staff-only comment pinned to a timeline entry, as the dispute page renders it. */
export interface TimelineCommentRow {
	authorId: string
	authorImage: string | null
	authorName: string
	body: string
	createdAt: Date
	id: string
	targetId: string
	targetKind: TimelineCommentTargetKind
}

/** Everything the review page renders for one submission. */
export interface SubmissionDetailView {
	/**
	 * The parts list the design week's funding is asked against. Frozen while a phase is in review, so what a reviewer reads here is what the decision is priced from.
	 */
	bom: BomLine[]
	/** The order-wide tax and shipping line, zero until set. */
	bomTaxShippingUsd: number
	breakdown: HoursBreakdown
	claimLive: boolean
	coverImageUrl: string | null
	links: ReviewLink[]
	priorReviews: PriorReview[]
	sessions: ReviewSession[]
	submission: SubmissionDetail
	/**
	 * Every hand-in on the project, including one still awaiting its first review. `priorReviews` cannot name those, so a timeline built from reviews alone drops a pending resubmission and reads as if the last decision still stands.
	 */
	submissions: ProjectSubmission[]
	themeLabel: string
	/** Staff-only comments on this dispute's timeline entries (decisions, hand-ins, messages, note, closing line). */
	timelineComments: TimelineCommentRow[]
}

export async function getSubmissionDetail(
	submissionId: string,
	reviewerId?: string,
	flags?: { includeContact?: boolean; includeRiskFlags?: boolean; includeVoided?: boolean },
): Promise<SubmissionDetailView | null> {
	const includeContact = flags?.includeContact ?? false
	const includeRiskFlags = flags?.includeRiskFlags ?? false
	// A voided review (scripts/void-reviewer) is history only admins see: the next reviewer judges the hand-in as if it had never been reviewed.
	const includeVoided = flags?.includeVoided ?? true
	const row = await loadSubmissionDetail(submissionId)
	if (!row) return null
	if (!includeVoided) row.reviews = row.reviews.filter(review => review.voidedAt === null)
	const project = row.themeProject
	if (!project) return null
	// Your own work is not reviewable by you, so it is not visible here either. Null rather than a 403: the review surface should not confirm that this is a submission you merely lack rights over.
	if (reviewerId && project.userId === reviewerId) return null
	const maker = project.user
	if (!maker) return null

	// Maker contact + risk flags only for ADMIN/AUDITOR (contact) and REVIEW_HOURS holders (risk flags) – the volume reviewer role gets the work, not the person (M6). Redacted here, before any caller can render or serialize them.
	if (!includeContact) {
		maker.email = ""
		maker.slackId = null
	}
	if (!includeRiskFlags) {
		maker.verificationStatus = null
		maker.fraudFlagged = false
	}

	const [breakdown, sessions, links, priorReviews, projectSubmissions, bom] = await Promise.all([
		reviewBreakdown(row.themeProjectId, row.phase, { asDecided: row.resolvedResult === ReviewResult.APPROVED }),
		loadSessions(row.phase, row.themeProjectId),
		loadLinks(row.phase, row.themeProjectId),
		loadPriorReviews(row.themeProjectId),
		loadProjectSubmissions(row.themeProjectId),
		listBom(row.themeProjectId),
	])
	const parsed = parseSubmissionRow(row)
	if (!parsed.themeProject?.user) return null
	// Who closed the dispute, fetched by the id on the row (the model has no resolver relation), so a reviewer surface can name them in the outcome line.
	if (parsed.dispute?.resolvedById) {
		const resolver = await db.orm.public.User.whereUnique({ id: parsed.dispute.resolvedById })
			.select("displayName", "id", "image", "name", "slackId")
			.first()
		parsed.dispute.resolvedByName = displayName(resolver, "A reviewer")
		parsed.dispute.resolvedByImage = avatarUrl(resolver)
	}
	const submission: SubmissionDetail = {
		...parsed,
		themeProject: { ...parsed.themeProject, user: parsed.themeProject.user },
	}

	const view = {
		bom,
		bomTaxShippingUsd: project.bomTaxShippingUsd ?? 0,
		breakdown,
		claimLive: submission.claim !== null && submission.claim.expiresAt.getTime() > Date.now(),
		coverImageUrl: publicUrlFor(project.coverImageKey),
		links: links.map(parseLinkRow),
		priorReviews: priorReviews.filter(review => includeVoided || review.voidedAt === null).map(parsePriorReviewRow),
		sessions: sessions.map(parseSessionRow),
		submission,
		submissions: projectSubmissions.map(parseProjectSubmissionRow),
		themeLabel: themeLabel(project.theme),
	}

	// Reviews written before reviewer ids were recorded carry only the reviewer's email, so their name cannot link anywhere until the id is found. Resolve those users by email and attach them: the name then links to their profile (and reads as their name, not their email, where they have one).
	const emailReviews = [...view.submission.reviews, ...view.priorReviews].filter(
		review => review.reviewerId === null && review.reviewerEmail !== null,
	)
	if (emailReviews.length > 0) {
		const emails = [...new Set(emailReviews.flatMap(review => (review.reviewerEmail ? [review.reviewerEmail] : [])))]
		const users = await db.orm.public.User.where(user => user.email.in(emails))
			.select("displayName", "email", "id", "image", "name", "slackId")
			.all()
		const byEmail = new Map(users.map(user => [user.email.toLowerCase(), user]))
		for (const review of emailReviews) {
			const person = review.reviewerEmail ? byEmail.get(review.reviewerEmail.toLowerCase()) : undefined
			if (!person) continue
			review.reviewerId = person.id
			// Only what the review's own reviewer is loaded with: the email was needed for the match alone.
			const { email: _email, ...reviewer } = person
			review.reviewer = reviewer
		}
	}

	// Staff-only comments on every entry this page's timeline can show: this hand-in's and later same-phase hand-ins' decisions, those hand-ins themselves (from the submissions list, so a hand-in still awaiting its first review can carry one too), and the dispute's note, messages, and closing line.
	const priorPhase = view.priorReviews.filter(prior => prior.submission.phase === submission.phase)
	const commentTargets = [
		...view.submission.reviews.map(review => ({ id: review.id, kind: TimelineCommentTargetKind.DECISION })),
		...priorPhase.map(prior => ({ id: prior.id, kind: TimelineCommentTargetKind.DECISION })),
		...view.submissions
			.filter(handIn => handIn.phase === submission.phase)
			.map(handIn => ({ id: handIn.id, kind: TimelineCommentTargetKind.RESUBMISSION })),
		...(parsed.dispute
			? [
					{ id: parsed.dispute.id, kind: TimelineCommentTargetKind.DISPUTE_NOTE },
					{ id: parsed.dispute.id, kind: TimelineCommentTargetKind.DISPUTE_OUTCOME },
					...parsed.dispute.messages.map(message => ({
						id: message.id,
						kind: TimelineCommentTargetKind.DISPUTE_MESSAGE,
					})),
				]
			: []),
	]
	const commentRows = await timelineCommentsFor(row.themeProjectId, commentTargets)

	return {
		...view,
		timelineComments: commentRows.map(comment => ({
			authorId: comment.authorId,
			authorImage: avatarUrl(comment.author),
			authorName: displayName(comment.author, "A reviewer"),
			body: comment.body,
			createdAt: parseDbTimestamp(comment.createdAt),
			id: comment.id,
			targetId: comment.targetId,
			targetKind: comment.targetKind,
		})),
	}
}

export interface OpenDispute {
	createdAt: Date
	id: string
	/** Replies so far, so the panel can say whether a reviewer has answered. */
	messageCount: number
	note: string
	participant: string
	phase: Phase
	projectTitle: string
	submissionId: string
	themeLabel: string
	themeProjectId: string
}

/**
 * Disputes no one has closed yet, oldest first.
 *
 * Surfaced on the program page so a maker asking for a second look is not left waiting on a queue nobody is watching.
 */
export async function getOpenDisputes(): Promise<OpenDispute[]> {
	const rows = await db.orm.public.ReviewDispute.where({ resolvedAt: null })
		.include("messages", messages => messages.count())
		.include("submission", submission =>
			submission
				.select("id", "phase")
				.include("themeProject", project =>
					project.select("id", "theme", "title").include("user", user => user.select("displayName", "email", "name")),
				),
		)
		.orderBy(dispute => dispute.createdAt.asc())
		.all()

	return rows.flatMap(dispute => {
		const { submission } = dispute
		if (!submission) {
			console.error(`[review-disputes] dispute ${dispute.id} has no submission; skipped`)
			return []
		}
		const { themeProject: project } = submission
		if (!project) {
			console.error(`[review-disputes] dispute ${dispute.id} has no project; skipped`)
			return []
		}
		const { user } = project
		if (!user) {
			console.error(`[review-disputes] dispute ${dispute.id} has no author; skipped`)
			return []
		}
		return [
			{
				createdAt: parseDbTimestamp(dispute.createdAt),
				id: dispute.id,
				messageCount: dispute.messages,
				note: dispute.note,
				participant: displayName(user, user.email),
				phase: submission.phase,
				projectTitle: projectDisplayTitle(project),
				submissionId: submission.id,
				themeLabel: themeLabel(project.theme),
				themeProjectId: project.id,
			},
		]
	})
}
