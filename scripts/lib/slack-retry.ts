import { describeError } from "../../src/lib/errors"

export const delay = (ms: number): Promise<void> => Bun.sleep(ms)

/**
 * Run a Slack read, waiting out `ratelimited` answers and transient network failures instead of failing the call.
 *
 * The audit reads hundreds of threads back to back, which exhausts Slack's burst allowance partway through; without this the tail of the window reads back as hundreds of failures. A DNS or timeout blip mid-sweep fails the same way, so those retry too. Slack's requested wait rides in the error detail (see `withRetryAfter` in the Slack client); absent that, back off exponentially.
 */
export async function withSlackRetry<T>(label: string, run: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++)
		try {
			return await run()
		} catch (err) {
			const message = describeError(err)
			const transient =
				message.includes("EAI_AGAIN")
				|| message.includes("ENOTFOUND")
				|| message.includes("timed out")
				|| message.includes("fetch failed")
			if ((!message.includes("ratelimited") && !transient) || attempt >= 8) throw err
			const retryAfter = /retry after (\d+)s/.exec(message)?.[1]
			const waitMs = retryAfter ? Number(retryAfter) * 1000 : Math.min((transient ? 2000 : 5000) * 2 ** attempt, 60_000)
			console.warn(`${label} failed (${message}); waiting ${Math.round(waitMs / 1000)}s (attempt ${attempt + 1})`)
			await delay(waitMs)
		}
}
