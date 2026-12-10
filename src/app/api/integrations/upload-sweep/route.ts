import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import { recordSyncRun } from "@/lib/sync-run-log"
import { sweepUnconfirmedUploads } from "@/lib/uploads/sweep"

/**
 * Deletes uploaded objects that were never confirmed past their grace day (see `lib/uploads/sweep`), hourly.
 *
 * Runs cluster-internal like the other slow listing jobs: a first pass over a bucket with real history lists
 * every folder and deletes a capped batch, which is more than the public ingress's ~100s edge allows.
 */
export const maxDuration = 300

export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const dryRun = wantsDryRun(req)
	const result = await sweepUnconfirmedUploads({ dryRun })
	if (!dryRun)
		await recordSyncRun("upload_sweep", {
			deferred: result.deferred,
			deleted: result.deleted,
			dryRun: result.dryRun,
			examined: result.examined,
		})
	return ok(result)
})
