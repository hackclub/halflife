import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { scheduledWeekFor } from "@/lib/config/program"
import type { Phase, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import { isWeekOpen } from "@/lib/program"

/** What a maker may reach and see of their own project, shared by the REST project routes and the RPC routers. */

/**
 * The project row without its reviewer attribution columns.
 *
 * The IDs name the (often teen) reviewer who decided a phase, and nothing on the maker's side reads them – the page shows decisions, never deciders – so no answer to a maker may carry them. Keep the list in sync with any new reviewer-attribution column.
 */
export function withoutReviewerIds<T extends { buildReviewedById: string | null; designReviewedById: string | null }>(
	project: T,
): Omit<T, "buildReviewedById" | "designReviewedById"> {
	const { buildReviewedById: _buildReviewer, designReviewedById: _designReviewer, ...safe } = project
	return safe
}

/** A live entry on one of the caller's own live projects, with the project's statuses, or null for anyone else's. */
export async function loadOwnedSession(userId: string, projectId: string, sessionId: string) {
	const session = await db.orm.public.WorkSession.where({ deletedAt: null, id: sessionId, themeProjectId: projectId })
		.where(row => row.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.include("themeProject", project => project.select("buildStatus", "designStatus", "theme"))
		.first()
	return session?.themeProject ? { ...session, themeProject: session.themeProject } : null
}

/** Whether an entry's own week still takes changes. A passed week's entries are the record it is judged on, so they stay put. */
export const sessionWeekOpen = (
	userId: string,
	projectId: string,
	session: { phase: Phase; themeProject: { theme: Theme } },
): Promise<boolean> => isWeekOpen(userId, projectId, scheduledWeekFor(session.themeProject.theme, session.phase))
