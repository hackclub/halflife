import "server-only"
import { listBom } from "@/lib/bom"
import { getThemeDef, themeLabel, WARMUP_WEEK_ID } from "@/lib/config/program"
import { projectTierId } from "@/lib/config/tiers"
import { Theme } from "@/lib/enums"
import type { FileUpdate } from "@/lib/forge-write"
import db from "@/lib/prisma8"
import { bomUpdate, legacyBomDeletion, renderJournal } from "@/lib/repo-sync-files"
import { parseDbTimestamp } from "@/lib/time"

/** A project with everything its synced files are rendered from. */
export const loadSyncProject = (themeProjectId: string) =>
	db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.include("user", user => user.select("email", "id"))
		.include("workSessions", sessions =>
			sessions
				.orderBy(session => session.createdAt.asc())
				.select("content", "createdAt", "effectiveDate", "hoursClaimed", "id", "phase", "title")
				.where({ deletedAt: null })
				.include("timelapses", timelapse => timelapse.select("externalId", "playbackUrl")),
		)
		.first()

export type SyncProject = NonNullable<Awaited<ReturnType<typeof loadSyncProject>>>

/** The title a project's files and commits carry. */
export const syncTitle = (project: SyncProject): string => project.title || themeLabel(project.theme)

/** The files one sync writes for a project, as it stands now. */
export async function syncFilesFor(project: SyncProject): Promise<FileUpdate[]> {
	const isWarmup = project.theme === Theme.WARMUP
	const journal = renderJournal(
		{
			description: project.description,
			id: project.id,
			isWarmup,
			repoUrl: project.githubRepo,
			themeLabel: themeLabel(project.theme),
			tier: projectTierId(project),
			title: syncTitle(project),
			weekId: isWarmup ? WARMUP_WEEK_ID : getThemeDef(project.theme).designWeek,
		},
		project.workSessions.map(session => ({
			content: session.content,
			createdAt: parseDbTimestamp(session.createdAt),
			effectiveDate: session.effectiveDate,
			hoursClaimed: session.hoursClaimed,
			id: session.id,
			phase: session.phase,
			timelapses: session.timelapses.map(timelapse => ({ url: timelapse.playbackUrl })),
			title: session.title,
		})),
	)
	return [
		journal,
		bomUpdate(await listBom(project.id), project.bomTaxShippingUsd ?? 0),
		// The BOM used to be markdown at BOM.md; the CSV replaces it, and the sync's old file is deleted so a repo never carries both.
		legacyBomDeletion(),
	]
}
