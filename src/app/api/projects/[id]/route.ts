import { fail, ok } from "@/lib/api"
import { getThemeDef } from "@/lib/config/program"
import { Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { type AuthedContext, withSession } from "@/lib/guards"
import { getHoursBreakdown } from "@/lib/hours"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db from "@/lib/prisma8"
import { withFields } from "@/lib/rows"
import { parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string }>
}

/**
 * The project detail read stays REST (no browser caller fetches it); the writes beside it are RPC procedures in `lib/rpc/routers/projects`.
 */

const parseList = <T extends { createdAt: string }>(
	rows: readonly T[],
): (Omit<T, "createdAt"> & { createdAt: Date })[] =>
	rows.map(r => withFields(r, { createdAt: parseDbTimestamp(r.createdAt) }))

export const GET = withSession(async (_req: Request, { params, gate }: Params & AuthedContext) => {
	const { id } = await params

	const row = await db.orm.public.ThemeProject.where({ deletedAt: null, id, userId: gate.user.id })
		.include("hackatimeLinks")
		.include("submissions", submissions => submissions.orderBy(s => s.createdAt.desc()).limit(10))
		.include("workSessions", sessions =>
			sessions
				.where({ deletedAt: null })
				.orderBy(session => session.createdAt.desc())
				.include("media")
				.include("timelapses"),
		)
		.first()
	// 404 rather than 403 for someone else's project: don't leak the ID space.
	if (!row) return fail("NOT_FOUND", "Project not found")

	const [design, build] = await Promise.all([
		getHoursBreakdown(row.id, Phase.DESIGN, { hidePendingCuts: true }),
		getHoursBreakdown(row.id, Phase.BUILD, { hidePendingCuts: true }),
	])

	// Prisma 8 reads timestamps as PostgreSQL text; the page works in Dates, so parse them at the boundary.
	const project = withFields(row, {
		approvedHoursAt: parseNullableTimestamp(row.approvedHoursAt),
		buildReviewedAt: parseNullableTimestamp(row.buildReviewedAt),
		createdAt: parseDbTimestamp(row.createdAt),
		deletedAt: parseNullableTimestamp(row.deletedAt),
		designApprovedHoursAt: parseNullableTimestamp(row.designApprovedHoursAt),
		designReviewedAt: parseNullableTimestamp(row.designReviewedAt),
		grantEmittedAt: parseNullableTimestamp(row.grantEmittedAt),
		hackatimeLinks: row.hackatimeLinks.map(link =>
			withFields(link, {
				cachedAt: parseNullableTimestamp(link.cachedAt),
				createdAt: parseDbTimestamp(link.createdAt),
				overlapFetchedAt: parseNullableTimestamp(link.overlapFetchedAt),
				reviewedAt: parseNullableTimestamp(link.reviewedAt),
			}),
		),
		namedAt: parseNullableTimestamp(row.namedAt),
		submissionExtensionUntil: parseNullableTimestamp(row.submissionExtensionUntil),
		submissions: parseList(row.submissions).map(submission =>
			withFields(submission, { resolvedAt: parseNullableTimestamp(submission.resolvedAt) }),
		),
		updatedAt: parseDbTimestamp(row.updatedAt),
		workSessions: parseList(row.workSessions).map(session =>
			withFields(session, {
				deletedAt: parseNullableTimestamp(session.deletedAt),
				media: parseList(session.media).map(m => withFields(m, { url: publicUrlFor(m.objectKey) })),
				reviewedAt: parseNullableTimestamp(session.reviewedAt),
				timelapses: session.timelapses.map(timelapse =>
					withFields(timelapse, {
						createdAt: parseDbTimestamp(timelapse.createdAt),
						recordedAt: parseNullableTimestamp(timelapse.recordedAt),
					}),
				),
			}),
		),
	})

	// Reviewer anonymity: the IDs below name the (often teen) reviewer who decided a phase or entry. Nothing on the maker's side reads them – the page shows decisions, never deciders – so they are stripped before responding.
	const safeProject = withoutReviewerIds(project)
	// A reviewer's cut, and the note on it, stay off the maker's side until the cut applies (see `hidePendingCuts`).
	const safeSessions = hidePendingCuts(safeProject.workSessions, () => project).map(
		({ reviewedById: _sessionReviewer, ...session }) => session,
	)
	const safeLinks = hidePendingCuts(safeProject.hackatimeLinks, () => project).map(
		({ reviewedById: _linkReviewer, ...link }) => link,
	)

	return ok({
		hours: { build, design },
		project: {
			...safeProject,
			coverImageUrl: publicUrlFor(project.coverImageKey),
			hackatimeLinks: safeLinks,
			// A T1 approval held for T2 is not a decision yet, so its hand-in reads as still waiting.
			submissions: safeProject.submissions.map(submission =>
				submission.resolvedResult === ReviewResult.APPROVED
				&& (submission.phase === Phase.DESIGN ? project.designStatus : project.buildStatus) === PhaseStatus.in_review
					? { ...submission, resolvedAt: null, resolvedResult: null }
					: submission,
			),
			workSessions: safeSessions,
		},
		theme: getThemeDef(project.theme),
	})
})

/**
 * The project row without its reviewer attribution columns.
 *
 * The IDs name the (often teen) reviewer who decided a phase, and nothing on the maker's side reads them – the page shows decisions, never deciders – so no answer from this route may carry them. Both the GET and the PATCH's "nothing changed" early answer returned the whole row, which is how they leaked. Keep the list in sync with any new reviewer-attribution column.
 */
function withoutReviewerIds<T extends { buildReviewedById: string | null; designReviewedById: string | null }>(
	project: T,
): Omit<T, "buildReviewedById" | "designReviewedById"> {
	const { buildReviewedById: _buildReviewer, designReviewedById: _designReviewer, ...safe } = project
	return safe
}
