import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { reissueRefundedCards } from "@/lib/grant-card-reissue"
import { syncGrantReturnCoins } from "@/lib/grant-return-coins"
import { syncBufferTopUps } from "@/lib/hcb-buffer-topups"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import { syncPrizeTopUpReturns } from "@/lib/prize-top-up-coins"
import { getProgramSettings } from "@/lib/program"

/**
 * Records the buffer top-ups made on HCB into card grants, marks the grants handed back, reissues refunds as new cards when that is switched on in the program settings, and pays the coins those returns earn.
 *
 * Writes only what is new. `?dryRun=true` reports what it would record without writing. Run daily at 07:20 UTC by the `hcb-buffer-sync` job: it reads every card grant's disbursements in turn, and a return is paid on the first run after it lands on HCB.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const dryRun = wantsDryRun(req)
	const buffer = await syncBufferTopUps({ dryRun })
	// Before the coins: a swept refund would otherwise be paid as coins as well as a card.
	// While reissuing is switched off the refunds are only listed, and still held back from the coins so they can be sent later.
	const { grantReissueEnabled } = await getProgramSettings()
	const reissues = await reissueRefundedCards({ dryRun: dryRun || !grantReissueEnabled, refunds: buffer.refunds })
	if (!grantReissueEnabled && reissues.outcomes.length > 0)
		console.info(`[hcb-buffer-sync] reissue is off, would send ${JSON.stringify(reissues.outcomes)}`)
	const coins = await syncGrantReturnCoins({
		dryRun,
		held: reissues.held,
		heldRefunds: reissues.heldRefunds,
		legacy: buffer.legacyCopies,
		pending: buffer.pendingReturns,
	})
	const prizeTopUpCoins = dryRun ? 0 : await syncPrizeTopUpReturns(buffer.prizeReturns)
	// The job's log cannot be read back, so a dry run also writes its findings to the app log, where they can be searched.
	if (dryRun)
		console.info(
			`[hcb-buffer-sync] dry run report ${JSON.stringify({ canceledWithoutReturn: buffer.canceledWithoutReturn, coins, grantStatuses: buffer.grantStatuses, reissues: reissues.outcomes, returnsSeen: buffer.returnsSeen })}`,
		)
	// Flagged on every run, dry or live: a design over its cap is money a person has to look at, not something the sync takes back.
	if (coins.overpaid.length > 0)
		console.info(
			`[hcb-buffer-sync] designs paid more return coins than their cap allows ${JSON.stringify(coins.overpaid)}`,
		)
	return ok({ buffer, coins, prizeTopUpCoins, reissues: reissues.outcomes })
})
