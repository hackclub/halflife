import type { NextRequest } from "next/server"
import { ok } from "@/lib/api"
import { wantsDryRun, withIntegrationRoute } from "@/lib/integration-route"
import { findUnchecked, isSporkConfigured, SPORK_TIMEOUT_MS, screenWithSpork, TelescreenError } from "@/lib/telescreen"

export const maxDuration = 1800

const SPORK_BUDGET_MS = 15 * 60_000
const STOP_STATUSES = new Set([401, 429, 503])

/**
 * Screen what Spork missed (see lib/telescreen) – projects still in review that were never screened since they were handed in, or failed over an hour ago. Spork screens one repo at a time and a big STEP model takes minutes, so it stops starting new ones once it could run past its budget, or when Spork refuses the key or is rate limited; the rest wait for the next run.
 *
 * `?dryRun=true` reports what is pending without writing.
 */
export const POST = withIntegrationRoute(async (req: NextRequest) => {
	const pending = await findUnchecked()
	if (wantsDryRun(req)) return ok({ dryRun: true, pending })

	const spork = { failed: 0, left: 0, screened: 0 }
	if (isSporkConfigured()) {
		const stopAt = Date.now() + SPORK_BUDGET_MS - SPORK_TIMEOUT_MS
		for (const [n, themeProjectId] of pending.entries()) {
			if (Date.now() > stopAt) {
				spork.left = pending.length - n
				break
			}
			try {
				await screenWithSpork(themeProjectId)
				spork.screened++
			} catch (err) {
				spork.failed++
				// The key was refused (401), could not be checked (503), or Spork is rate limited (429): the rest would fail the same way.
				if (err instanceof TelescreenError && err.status !== null && STOP_STATUSES.has(err.status)) {
					spork.left = pending.length - n - 1
					break
				}
			}
		}
	}

	return ok({ spork })
})
