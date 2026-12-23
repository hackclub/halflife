import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { type Phase, PhaseStatus, type ReviewPass, ReviewResult } from "@/lib/enums"
import { pageResult, readCursor } from "@/lib/pagination"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { deciderName } from "@/lib/review-platform/review-rows"
import type { ReviewViewer } from "@/lib/review-platform/types"
import { containsPattern } from "@/lib/text"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/** `standing` is a decision still in force; `reversed` is one that was undone, taken back or replaced. */
export type PastReviewState = "reversed" | "standing"

export interface PastReviewFilters {
	/** Inclusive. */
	from?: Date
	makerId?: string
	/** Only the viewer's own decisions. */
	mine?: boolean
	phase?: Phase
	projectId?: string
	/** Matches the project's title or the maker's name. */
	q?: string
	result?: ReviewResult
	/** Matches the reviewer's name, and their email only for a viewer who may see emails. */
	reviewer?: string
	state?: PastReviewState
	submissionId?: string
	/** Exclusive. */
	to?: Date
}

export interface PastReview {
	approvedHours: number | null
	/** An approval that has not been applied for the maker yet, because T2 has not checked it. */
	awaitingT2: boolean
	createdAt: Date
	deflationReason: string | null
	/** The message the maker reads. */
	feedback: string
	grantUsd: number | null
	id: string
	/** The reviewer's internal note. Null for a viewer who may not see internal notes. */
	internalNote: string | null
	maker: { id: string; name: string }
	pass: ReviewPass
	phase: Phase
	project: { id: string; theme: string; title: string }
	result: ReviewResult
	reversedAt: Date | null
	reviewerId: string | null
	reviewerName: string
	state: PastReviewState
	submissionId: string
	technicalFeatures: string | null
	tier: number | null
	/** Why an admin threw the review out as unreliable. Only admins see voided reviews at all. */
	voidReason: string | null
}

/**
 * Every review decision, newest first, across all projects, including the ones later reversed.
 *
 * It keeps the review screen's rules: the viewer's own work is left out, a voided review is for admins only, and internal notes and emails follow the viewer's roles.
 */
export async function listPastReviews(
	filters: PastReviewFilters,
	opts: { cursor?: string; limit: number },
	viewer: ReviewViewer,
): Promise<{ count: number; items: PastReview[]; nextCursor: string | null }> {
	const { from, makerId, phase, projectId, to } = filters
	let reviews = db.orm.public.SubmissionReview.where(review =>
		review.submission.some(submission => submission.themeProject.some(project => project.userId.neq(viewer.id))),
	).where(review =>
		review.submission.some(submission => submission.themeProject.some(project => project.deletedAt.isNull())),
	)
	if (!viewer.isAdmin) reviews = reviews.where(review => review.voidedAt.isNull())
	if (filters.state) reviews = reviews.where({ invalidated: filters.state === "reversed" })
	if (filters.result) reviews = reviews.where({ result: filters.result })
	if (filters.mine) reviews = reviews.where({ reviewerId: viewer.id })
	if (filters.submissionId) reviews = reviews.where({ submissionId: filters.submissionId })
	if (from) reviews = reviews.where(review => review.createdAt.gte(formatDbTimestamp(from)))
	if (to) reviews = reviews.where(review => review.createdAt.lt(formatDbTimestamp(to)))
	if (phase) reviews = reviews.where(review => review.submission.some(submission => submission.phase.eq(phase)))
	if (projectId)
		reviews = reviews.where(review => review.submission.some(submission => submission.themeProjectId.eq(projectId)))
	if (makerId)
		reviews = reviews.where(review =>
			review.submission.some(submission => submission.themeProject.some(project => project.userId.eq(makerId))),
		)

	const term = filters.q?.trim()
	if (term) {
		const pattern = containsPattern(term)
		reviews = reviews.where(review =>
			review.submission.some(submission =>
				submission.themeProject.some(project =>
					or(
						project.title.ilike(pattern),
						project.user.some(user => or(user.name.ilike(pattern), user.displayName.ilike(pattern))),
					),
				),
			),
		)
	}

	const reviewer = filters.reviewer?.trim()
	if (reviewer) {
		const pattern = containsPattern(reviewer)
		// An Ari decision can store an email as the reviewer's name, so a stored name is searched only by those who may see emails.
		reviews = reviews.where(review => {
			const account = review.reviewer.some(user => or(user.name.ilike(pattern), user.displayName.ilike(pattern)))
			return viewer.seesEmail
				? or(account, review.reviewerName.ilike(pattern), review.reviewerEmail.ilike(pattern))
				: account
		})
	}

	const position = readCursor(opts.cursor)
	const ordered = reviews.orderBy([review => review.createdAt.desc(), review => review.id.desc()])
	const paged = position?.at ? ordered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id }) : ordered
	const [rows, { count }] = await Promise.all([
		paged
			.limit(opts.limit + 1)
			.include("reviewer", user => user.select("displayName", "name"))
			.include("submission", submission =>
				submission
					.select("id", "phase")
					.include("themeProject", project =>
						project
							.select("buildStatus", "designStatus", "id", "theme", "title")
							.include("user", user => user.select("displayName", "id", "name")),
					),
			)
			.all(),
		reviews.aggregate(a => ({ count: a.count() })),
	])
	const page = pageResult(rows, opts.limit, {
		at: row => parseDbTimestamp(row.createdAt),
		column: "createdAt",
		direction: "desc",
	})

	return {
		count,
		items: page.items.map(row => {
			const { submission } = row
			const project = submission?.themeProject
			if (!submission || !project?.user) throw new Error(`review ${row.id} has no project or maker`)
			return {
				approvedHours: row.hoursOverride ?? row.frozenApprovedHours,
				awaitingT2:
					!row.invalidated
					&& row.result === ReviewResult.APPROVED
					&& statusFor(project, submission.phase) === PhaseStatus.in_review,
				createdAt: parseDbTimestamp(row.createdAt),
				deflationReason: row.deflationReason,
				feedback: row.feedback,
				grantUsd: row.grantUsdOverride ?? row.frozenGrantUsd,
				id: row.id,
				internalNote: viewer.seesRiskFlags ? row.reason : null,
				maker: { id: project.user.id, name: displayName(project.user, "A maker") },
				pass: row.pass,
				phase: submission.phase,
				project: { id: project.id, theme: themeLabel(project.theme), title: projectDisplayTitle(project) },
				result: row.result,
				reversedAt: row.invalidatedAt === null ? null : parseDbTimestamp(row.invalidatedAt),
				reviewerId: row.reviewerId,
				reviewerName: deciderName(row, viewer),
				state: row.invalidated ? "reversed" : "standing",
				submissionId: row.submissionId,
				technicalFeatures: row.technicalFeatures,
				tier: row.tierOverride ?? row.frozenTier,
				voidReason: row.voidedAt === null ? null : (row.voidReason ?? "Voided"),
			}
		}),
		nextCursor: page.nextCursor,
	}
}
