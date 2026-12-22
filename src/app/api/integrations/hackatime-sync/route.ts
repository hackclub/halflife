import { or } from "@prisma/orm-postgres/orm-client"
import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { refreshLinkCache } from "@/lib/hackatime"
import { warmLinkOverlap } from "@/lib/hours"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import db from "@/lib/prisma8"
import { recordSyncRun } from "@/lib/sync-run-log"

export const maxDuration = 300

/**
 * At most this many links refreshed per run. The job runs every 15 minutes, and each link can sit on a 10-second Hackatime timeout, so an unbounded run over a real cohort exceeds `maxDuration` and is killed before it records anything.
 */
const BATCH_SIZE = 200

/**
 * Every integration route takes `?dryRun=true` and returns what it would have done without writing. This is the single thing that makes scheduled work debuggable in production.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const dryRun = wantsDryRun(req)
	const started = Date.now()

	const links = await db.orm.public.HackatimeLink.where(link =>
		or(link.hoursApproved.isNull(), link.claimedSecondsAtReview.isNotNull()),
	)
		// Least-recently refreshed first (never-refreshed before those), so a run that hits the batch bound still advances through the whole set instead of restarting at the same head of the list every 15 minutes.
		//
		// NULLS FIRST is not a detail: the partial index on cachedAt over the links waiting for a reviewer is built in that order, so this walks the index and takes the batch it needs rather than sorting the table four times an hour.
		.orderBy(link => link.cachedAt.asc({ nulls: "first" }))
		// cachedOverlap rides along so the warm below can tell a link whose recordings are already measured from one that is not, and the owner's id so a recording attached under another project can be found and warmed for.
		.include("themeProject", project => project.select("userId"))
		.select("cachedOverlap", "hackatimeProject", "id", "phase", "themeProjectId")
		.limit(BATCH_SIZE)
		.all()

	if (dryRun) return ok({ dryRun: true, failed: 0, scanned: links.length, updated: 0 })

	let updated = 0
	let failed = 0
	for (const link of links) {
		const result = await refreshLinkCache(link.id)
		if (result.stale) failed++
		else updated++
	}

	// The Hackatime overlap the deduplication depends on, warmed here rather than only when a recording is attached or a reviewer approves. Without this the seconds above are fresh while the overlap stays unmeasured, and every screen that reads the cache in between reports the same sitting twice – which is the complaint this run exists to end. The same warm measures the stretch both phases count for a twice-linked project, whose seconds would otherwise do the same double duty across phases.
	const overlap = await warmLinkOverlap(
		// The FK makes themeProject non-null in the database, but the contract types every relation as nullable; an orphan row (which the FK forbids) is skipped rather than warming against an empty id.
		links.flatMap(l =>
			l.themeProject
				? [
						{
							cachedOverlap: l.cachedOverlap,
							hackatimeProject: l.hackatimeProject,
							id: l.id,
							phase: l.phase,
							themeProjectId: l.themeProjectId,
							userId: l.themeProject.userId,
						},
					]
				: [],
		),
	)

	const summary = {
		durationMs: Date.now() - started,
		failed,
		limited: links.length === BATCH_SIZE,
		overlapFailed: overlap.failed,
		overlapWarmed: overlap.warmed,
		pairFailed: overlap.pairFailed,
		pairWarmed: overlap.pairWarmed,
		scanned: links.length,
		updated,
	}
	await recordSyncRun("hackatime", summary)
	return ok(summary)
})
