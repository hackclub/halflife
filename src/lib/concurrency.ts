import "server-only"
import { setTimeout as delay } from "node:timers/promises"

/**
 * A queue that lets at most `max` callers through at once.
 *
 * Both forge clients cap their concurrency for the same reason – a burst of hand-ins is a spike against a per-second quota – but they cap different pools: reads over the shared proxy, writes over each maker's own token. Each module therefore gets its own instance from this factory rather than sharing one counter, which would make a read queue behind an unrelated write.
 *
 * Release transfers the slot to the longest-waiting caller instead of freeing it and letting the waiter re-take it: the count stays at `max` across the handover, so a caller acquiring in the same tick as a release cannot slip in ahead of the waiter (which would admit `max + 1` holders) and the waiter's wake-up needs no re-check. Release is idempotent, so a double release cannot mint a slot that does not exist.
 */
export function createSlot(max: number): () => Promise<() => void> {
	let inFlight = 0
	const waiting: (() => void)[] = []

	return async () => {
		if (inFlight >= max) {
			const { promise, resolve } = Promise.withResolvers<void>()
			waiting.push(resolve)
			await promise
		} else inFlight++

		let released = false
		return () => {
			if (released) return
			released = true
			if (waiting.length > 0) waiting.shift()?.()
			else inFlight--
		}
	}
}

export const sleep = (ms: number): Promise<void> =>
	// Bun is the production runtime and the test runner, but `next start` runs on Node in CI's e2e job and on anyone running the built server without Bun.
	typeof Bun === "undefined" ? delay(ms) : Bun.sleep(ms)
