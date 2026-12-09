import { rpc, rpcResult } from "@/lib/rpc/client"
import type { SendResult } from "@/lib/use-action"

/**
 * Drives the chunked issue procedure until a batch has nothing pending left.
 *
 * The procedure pays a few rows per call (`GRANT_CARD_CHUNK_SIZE`) so one request does not outlive the proxy's timeout,
 * and leaves the rest for the next call. Every caller that wants a batch finished therefore has to ask again; this is
 * the one loop they share, so a resume cannot stop after a single chunk while an issue run finishes.
 *
 * The round and outcome types are the procedure's own output type, read off the client – the hand-written mirror schemas this file used to keep in sync with the route are gone, and a changed field is now a compile error here rather than a validation failure at runtime.
 */

export type GrantCardBatchRound = Awaited<ReturnType<typeof rpc.admin.grantCards.processBatch>>
export type GrantCardBatchOutcome = GrantCardBatchRound["outcomes"][number]

/** 200 rounds of the route's own chunk size is far more than any real batch, and stops a route that never settles. */
const MAX_ROUNDS = 200

/**
 * Process the batch end to end, handing each round's result to `onRound` so the caller can show progress.
 *
 * A round that claims nothing means another request holds the rest, so asking again in a tight loop would only hammer
 * the route; the batch is resumable once those claims expire.
 */
export async function processGrantCardBatch(
	batchId: string,
	onRound: (round: GrantCardBatchRound) => void,
): Promise<SendResult<GrantCardBatchRound>> {
	for (let round = 0; round < MAX_ROUNDS; round++) {
		const result = await rpcResult(() => rpc.admin.grantCards.processBatch({ id: batchId }))
		if (!result.ok) return result
		onRound(result.data)
		if (result.data.remaining === 0) return result
		if (result.data.outcomes.length === 0)
			return {
				message: "The remaining grants are already being processed. Resume this batch in a few minutes.",
				ok: false,
			}
	}
	return {
		message: "The batch did not finish after 200 rounds. Resume it from the recent batches list.",
		ok: false,
	}
}
