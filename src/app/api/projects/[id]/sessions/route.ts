import type { NextRequest } from "next/server"
import { fail, ok, parseQuery } from "@/lib/api"
import { type AuthedContext, withSession } from "@/lib/guards"
import { decodeCursor, pageResult, paginationQuery } from "@/lib/pagination"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db from "@/lib/prisma8"
import { withFields } from "@/lib/rows"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string }>
}

/**
 * The entries list read stays REST (no browser caller fetches it; the trail snapshot carries entries); creating an entry is the `projects.createSession` RPC procedure.
 */

/** The entries' order: newest first, with the id as the tiebreaker. Cursor pages carry both halves of that position, so a page boundary never drops an entry or hands one out twice. */
const parseSessionDates = <T extends { createdAt: string; deletedAt: string | null; reviewedAt: string | null }>(
	session: T,
): Omit<T, "createdAt" | "deletedAt" | "reviewedAt"> & {
	createdAt: Date
	deletedAt: Date | null
	reviewedAt: Date | null
} => ({
	...session,
	createdAt: parseDbTimestamp(session.createdAt),
	deletedAt: parseNullableTimestamp(session.deletedAt),
	reviewedAt: parseNullableTimestamp(session.reviewedAt),
})

export const GET = withSession(async (req: NextRequest, { params, gate }: Params & AuthedContext) => {
	const { id } = await params

	const query = parseQuery(req, paginationQuery)
	if (query.error) return query.error

	const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id, userId: gate.user.id })
		.select("buildStatus", "designStatus", "id")
		.include("submissions", submissions => submissions.select("createdAt", "phase"))
		.first()
	if (!project) return fail("NOT_FOUND", "Project not found")

	const filtered = db.orm.public.WorkSession.where({ deletedAt: null, themeProjectId: id }).orderBy([
		session => session.createdAt.desc(),
		session => session.id.desc(),
	])
	// Only the API reads this list, so a cursor that is not one of ours is a bad request rather than a page to fall back to.
	const position = query.data.cursor === undefined ? null : decodeCursor(query.data.cursor)
	const rows = await (position?.at
		? filtered.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
		: filtered
	)
		.limit(query.data.limit + 1)
		.include("media")
		.include("timelapses")
		.all()
	const page = pageResult(rows, query.data.limit, {
		at: row => parseDbTimestamp(row.createdAt),
		column: "createdAt",
		direction: "desc",
	})
	return ok({
		// Reviewer anonymity: `reviewedById` names the (often teen) reviewer who approved the entry, and nothing on the maker's side reads it – the page shows decisions, never deciders. The sibling GET in projects/[id]/route.ts strips the same column; keep the two in step.
		items: hidePendingCuts(page.items, () => project).map(({ reviewedById: _reviewer, ...s }) =>
			withFields(parseSessionDates(s), {
				media: s.media.map(m =>
					withFields(m, {
						createdAt: parseDbTimestamp(m.createdAt),
						url: publicUrlFor(m.objectKey),
					}),
				),
				timelapses: s.timelapses.map(t =>
					withFields(t, {
						createdAt: parseDbTimestamp(t.createdAt),
						recordedAt: parseNullableTimestamp(t.recordedAt),
					}),
				),
			}),
		),
		nextCursor: page.nextCursor,
	})
})
