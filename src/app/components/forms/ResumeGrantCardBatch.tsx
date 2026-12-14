"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Callout } from "@/app/components/ui"
import { plural } from "@/lib/numbers"
import { processGrantCardBatch } from "@/lib/process-grant-card-batch"
import { useAction } from "@/lib/use-action"

/**
 * Finish an interrupted issue run, driving every chunk instead of one.
 *
 * The route pays a few rows per request so no call outlives the proxy's timeout, and the create form has always looped
 * the endpoint until nothing was pending. This page's button sent a single request, so a batch left by a closed tab
 * needed one press per chunk to clear. It now runs the same loop and says how much is left.
 */
export function ResumeGrantCardBatch({ batchId, pending }: Readonly<{ batchId: string; pending: number }>) {
	const router = useRouter()
	const { busy, error, run } = useAction()
	const [progress, setProgress] = useState<{ processed: number; remaining: number } | null>(null)

	function resume() {
		setProgress({ processed: 0, remaining: pending })
		void run("resume", async () => {
			try {
				return await processGrantCardBatch(batchId, round => {
					setProgress(current => ({
						processed: (current?.processed ?? 0) + round.outcomes.length,
						remaining: round.remaining,
					}))
				})
			} finally {
				// Rows may have been paid even when the run stops early, so the page is stale either way.
				router.refresh()
			}
		})
	}

	return (
		<span className="hl-stack hl-stack--tight">
			<Button disabled={busy !== null} onClick={resume} variant="primary">
				{busy ? "Resuming…" : `Resume ${plural(pending, "grant")}`}
			</Button>
			{progress ? (
				<span className="hl-hint">
					{progress.processed} processed{progress.remaining > 0 ? `, ${progress.remaining} left` : ", finished"}
				</span>
			) : null}
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</span>
	)
}
