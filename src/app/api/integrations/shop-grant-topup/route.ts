import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { HttpError } from "@/lib/errors"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import { runShopGrantCardTopUps } from "@/lib/shop-grant-card-topup"
import { parseRunLimit, SHOP_LOCK_UPDATE_RUN_CAP, SHOP_TOP_UP_RUN_CAP } from "@/lib/shop-grant-card-topup-limits"

/**
 * Top live prize cards up to the coins their orders spent, from the scheduled job.
 *
 * Each run sends at most a capped batch, so a backlog drains over several runs. `?dryRun=true` reports the plan without sending. `?topUps=N` and `?locks=N` set how many top-ups and lock updates this run makes, each at most its cap; zero skips that kind of change. A run with nothing to send still answers 200, so the job log shows it ran.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const topUpLimit = parseRunLimit(req.nextUrl.searchParams.get("topUps"), SHOP_TOP_UP_RUN_CAP)
	const lockLimit = parseRunLimit(req.nextUrl.searchParams.get("locks"), SHOP_LOCK_UPDATE_RUN_CAP)
	if (topUpLimit === null || lockLimit === null)
		throw new HttpError("VALIDATION_FAILED", "topUps and locks must be whole numbers within the run caps")
	const result = await runShopGrantCardTopUps({
		actor: null,
		dryRun: wantsDryRun(req),
		lockLimit,
		topUpLimit,
	})
	return ok(result)
})
