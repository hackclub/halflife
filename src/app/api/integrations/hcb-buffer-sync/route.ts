import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { reissueRefundedCards } from "@/lib/grant-card-reissue"
import { syncGrantReturnCoins } from "@/lib/grant-return-coins"
import { syncBufferTopUps } from "@/lib/hcb-buffer-topups"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"

/**
 * Records the buffer top-ups made on HCB into card grants, marks the grants handed back, reissues refunds as new cards, and pays the coins those returns earn.
 *
 * Writes only what is new. `?dryRun=true` reports what it would record without writing. Run hourly by the `hcb-buffer-sync` job: it reads every card grant's disbursements in turn, and a return is paid on the first run after it lands on HCB.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const dryRun = wantsDryRun(req)
	const buffer = await syncBufferTopUps({ dryRun })
	// Before the coins: a swept refund would otherwise be paid as coins as well as a card.
	const reissues = await reissueRefundedCards({ dryRun, refunds: buffer.refunds })
	const coins = await syncGrantReturnCoins({
		dryRun,
		held: reissues.held,
		legacy: buffer.legacyCopies,
		pending: buffer.pendingReturns,
	})
	// The job's log cannot be read back, so a dry run also writes its findings to the app log, where they can be searched.
	if (dryRun)
		console.info(
			`[hcb-buffer-sync] dry run report ${JSON.stringify({ canceledWithoutReturn: buffer.canceledWithoutReturn, coins, grantStatuses: buffer.grantStatuses, reissues: reissues.outcomes, returnsSeen: buffer.returnsSeen })}`,
		)
	return ok({ buffer, coins, reissues: reissues.outcomes })
})
