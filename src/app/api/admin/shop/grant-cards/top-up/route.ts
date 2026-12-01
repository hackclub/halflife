import { ok } from "@/lib/api"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { runShopGrantCardTopUps } from "@/lib/shop-grant-card-topup"

/**
 * Top prize cards up to the coins their orders spent, by hand.
 *
 * `?dryRun=true` returns the plan without sending anything, which is what the confirmation shows before a live run. A live run sends at most a capped batch, and says how many it left for the next run.
 */
export const POST = withWritePermission(Permission.FULFILL_ORDERS, async (req: Request, { gate }: AuthedContext) => {
	const dryRun = new URL(req.url).searchParams.get("dryRun") === "true"
	const result = await runShopGrantCardTopUps({ actor: gate.user, dryRun })
	return ok(result)
})
