import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import { runShopGrantCardTopUps } from "@/lib/shop-grant-card-topup"

/**
 * Top live prize cards up to the coins their orders spent, from the scheduled job.
 *
 * Each run sends at most a capped batch, so a backlog drains over several runs. `?dryRun=true` reports the plan without sending. A run with nothing to send still answers 200, so the job log shows it ran.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const result = await runShopGrantCardTopUps({ actor: null, dryRun: wantsDryRun(req) })
	return ok(result)
})
