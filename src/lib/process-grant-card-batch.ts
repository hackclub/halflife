import { z } from "zod"
import { type SendResult, sendJsonParsed } from "@/lib/use-action"

/**
 * Drives the chunked issue endpoint until a batch has nothing pending left.
 *
 * The route pays a few rows per call (`GRANT_CARD_CHUNK_SIZE`) so one request does not outlive the proxy's timeout,
 * and leaves the rest for the next call. Every caller that wants a batch finished therefore has to ask again; this is
 * the one loop they share, so a resume cannot stop after a single chunk while an issue run finishes.
 */

const OutcomeSchema = z.object({
	amountCents: z.number(),
	error: z.string().nullable(),
	hcbCardGrantId: z.string().nullable(),
	id: z.string(),
	projectId: z.string(),
	status: z.string(),
	title: z.string(),
})

const RoundSchema = z.object({
	batch: z.object({ id: z.string() }),
	outcomes: z.array(OutcomeSchema),
	remaining: z.number(),
})

export type GrantCardBatchOutcome = z.infer<typeof OutcomeSchema>
export type GrantCardBatchRound = z.infer<typeof RoundSchema>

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
		const result = await sendJsonParsed(RoundSchema, `/api/admin/grant-cards/batches/${batchId}/process`, { body: {} })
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
