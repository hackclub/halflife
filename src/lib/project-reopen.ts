import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { TOTAL_WEEKS, themeForDesignWeek } from "@/lib/config/program"
import { PhaseStatus, type Theme } from "@/lib/enums"
import db, { type DbOrTx } from "@/lib/prisma8"
import { designSubmissionsCloseAt, getProgramSettings, scheduledCloseFor } from "@/lib/program"
import { formatDbTimestamp } from "@/lib/time"

/**
 * The design weeks that hold a project the maker wiped after a rejection, and so may be started again.
 *
 * Read from the soft-deleted rows: a wipe keeps the rejected statuses on the row it removes, and only the maker's own delete sets `deletedById` to them. A rejection that is still live is not here, and nor is an admin's removal.
 */
export async function wipedRejectionWeeks(userId: string, client: DbOrTx = db): Promise<number[]> {
	const rows = await client.orm.public.ThemeProject.where(row =>
		and(
			row.userId.eq(userId),
			row.deletedAt.isNotNull(),
			row.deletedById.eq(userId),
			or(row.designStatus.eq(PhaseStatus.rejected), row.buildStatus.eq(PhaseStatus.rejected)),
		),
	)
		.select("theme")
		.all()
	return weeksOfThemes(new Set(rows.map(row => row.theme)))
}

/** The design weeks a set of themes belongs to. Warm-ups have no week and never match. */
export function weeksOfThemes(themes: Set<Theme>): number[] {
	const weeks: number[] = []
	for (let week = 1; week <= TOTAL_WEEKS; week += 1) {
		const theme = themeForDesignWeek(week)
		if (theme && themes.has(theme)) weeks.push(week)
	}
	return weeks
}

/**
 * Until when a passed design week reopens for a new project, or null when it does not.
 *
 * A week reopens only when the maker wiped its project after a rejection, the week has passed, and no live project holds it yet. It stays open until the design deadline, the same window a passed week's Submit keeps – so a deadline that has already passed is returned here and refused by the caller. Null when the program sets no deadline.
 */
export async function reopenedUntil(userId: string, week: number): Promise<Date | null> {
	if (!(await wipedRejectionWeeks(userId)).includes(week)) return null
	const theme = themeForDesignWeek(week)
	if (!theme) return null
	const live = await db.orm.public.ThemeProject.where({ deletedAt: null, theme, userId }).first()
	if (live) return null
	const settings = await getProgramSettings()
	if (new Date() < scheduledCloseFor(settings, week)) return null
	return designSubmissionsCloseAt(settings) ?? null
}

/**
 * Give a reopened project the same extension a participant's own would, so journaling and Submit open on it until the deadline.
 */
export async function reopenProject(projectId: string, until: Date): Promise<void> {
	await db.orm.public.ThemeProject.where({ id: projectId }).updateAll({
		submissionExtensionUntil: formatDbTimestamp(until),
	})
}
