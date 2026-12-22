import { and } from "@prisma/orm-postgres/orm-client"
import { ok } from "@/lib/api"
import { getThemeDef, themeLabel } from "@/lib/config/program"
import { Phase } from "@/lib/enums"
import { withSession } from "@/lib/guards"
import { makerRecordings, rollUpHours } from "@/lib/hours"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db from "@/lib/prisma8"

export const dynamic = "force-dynamic"

/**
 * Every project's hours rollup for the maker.
 *
 * The writes (creating the row for a week) are the `projects.create` RPC procedure; this read stays REST because no browser caller fetches it – the trail snapshot is server-rendered.
 */

export const GET = withSession(async (_req: Request, { gate }) => {
	// The rows behind every project's hours, loaded once for the whole list.
	//
	// This used to ask `getHoursBreakdown` for each project and phase, which is three queries each – six per project, on a page that shows every project the maker has. `rollUpHours` is the summation half of that breakdown, separated so a caller holding the rows in bulk can apply the same rules without the extra round trips.
	const [projects, storedSessions, storedLinks, recordings] = await Promise.all([
		db.orm.public.ThemeProject.where({ deletedAt: null, userId: gate.user.id })
			.select(
				"approvedHours",
				"buildStatus",
				"designApprovedHours",
				"designStatus",
				"grantUsd",
				"id",
				"theme",
				"tier",
				"title",
			)
			.include("submissions", submissions => submissions.select("createdAt", "phase"))
			.all(),
		db.orm.public.WorkSession.where({ deletedAt: null })
			.where(session =>
				session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(gate.user.id))),
			)
			.select("hoursApproved", "hoursClaimed", "hoursSource", "phase", "reviewedAt", "themeProjectId")
			.all(),
		db.orm.public.HackatimeLink.where(link =>
			link.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(gate.user.id))),
		)
			.select(
				"cachedOverlap",
				"cachedPairOverlap",
				"cachedSeconds",
				"claimedSecondsAtReview",
				"hackatimeProject",
				"hoursApproved",
				"phase",
				"reviewedAt",
				"themeProjectId",
			)
			.all(),
		// Every recording this maker has, on any project, phase or entry, so a link is measured against the sittings filmed under its name wherever they were journalled.
		makerRecordings(db, gate.user.id),
	])

	// The maker's own totals, so a reviewer's cut stays off them until it applies (see `hidePendingCuts`).
	const gates = new Map(projects.map(project => [project.id, project]))
	const sessions = hidePendingCuts(storedSessions, row => gates.get(row.themeProjectId))
	const links = hidePendingCuts(storedLinks, row => gates.get(row.themeProjectId))

	const items = projects.map(project => {
		const def = getThemeDef(project.theme)
		const design = rollUpHours(
			sessions.filter(s => s.themeProjectId === project.id && s.phase === Phase.DESIGN),
			links.filter(l => l.themeProjectId === project.id && l.phase === Phase.DESIGN),
			project.designApprovedHours,
			recordings,
		).effectiveHours
		const build = rollUpHours(
			sessions.filter(s => s.themeProjectId === project.id && s.phase === Phase.BUILD),
			links.filter(l => l.themeProjectId === project.id && l.phase === Phase.BUILD),
			project.approvedHours,
			recordings,
		).effectiveHours
		return {
			buildStatus: project.buildStatus,
			buildWeek: def.buildWeek,
			designStatus: project.designStatus,
			designWeek: def.designWeek,
			grantUsd: project.grantUsd,
			hours: { build, design },
			id: project.id,
			label: themeLabel(project.theme),
			slug: def.slug,
			theme: project.theme,
			tier: project.tier,
			title: project.title,
		}
	})

	// Program order, not insertion order.
	const ordered = items.toSorted((a, b) => a.designWeek - b.designWeek)
	return ok({ projects: ordered })
})
