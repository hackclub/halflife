import { afterEach, describe, expect, test } from "bun:test"
import { fetchWithRetry } from "@/lib/fetch-retry"

const realFetch = globalThis.fetch

afterEach(() => {
	globalThis.fetch = realFetch
})

/** A streamed body of `chunks` pieces, with no declared length – the shape a lying or chunked endpoint sends. */
function streamed(chunks: readonly string[]): Response {
	const encoder = new TextEncoder()
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
			controller.close()
		},
	})
	return new Response(body, { status: 200 })
}

/** Hangs until its signal aborts on the first call, and answers at once after that. */
function slowOnce(): { calls: number } {
	const seen = { calls: 0 }
	globalThis.fetch = async (_url: string | URL | Request, init?: RequestInit) => {
		seen.calls++
		init?.signal?.throwIfAborted()
		if (seen.calls > 1) return streamed(["recovered"])
		while (true) {
			await Bun.sleep(5)
			init?.signal?.throwIfAborted()
		}
	}
	return seen
}

describe("fetchWithRetry", () => {
	test("returns a small streamed body intact", async () => {
		globalThis.fetch = () => Promise.resolve(streamed(["hello ", "world"]))
		const res = await fetchWithRetry("https://example.test/x", { retries: 0 })
		expect(await res.text()).toBe("hello world")
	})

	test("refuses a streamed body past the cap instead of buffering it whole", async () => {
		let calls = 0
		globalThis.fetch = () => {
			calls++
			// Just over the 4 MB cap, in pieces, with no content-length to pre-refuse on.
			return Promise.resolve(
				streamed([
					"x".repeat(1024 * 1024),
					"x".repeat(1024 * 1024),
					"x".repeat(1024 * 1024),
					"x".repeat(1024 * 1024 + 1),
				]),
			)
		}
		const err: unknown = await fetchWithRetry("https://example.test/x", { retries: 0 }).catch((err_: unknown) => err_)
		expect(err).toBeInstanceOf(Error)
		expect(String(err instanceof Error ? err.message : err)).toContain("response too large")
		expect(calls).toBe(1)
	})

	test("a 5xx gets another attempt and the later answer is returned", async () => {
		let calls = 0
		globalThis.fetch = () => {
			calls++
			return Promise.resolve(calls === 1 ? new Response("oops", { status: 503 }) : streamed(["recovered"]))
		}
		const res = await fetchWithRetry("https://example.test/x", { retries: 1 })
		expect(res.status).toBe(200)
		expect(await res.text()).toBe("recovered")
		expect(calls).toBe(2)
	})

	test("each attempt gets its own deadline, so a timeout is retried", async () => {
		const seen = slowOnce()
		const res = await fetchWithRetry("https://example.test/x", { retries: 1, timeoutMs: 20 })
		expect(await res.text()).toBe("recovered")
		expect(seen.calls).toBe(2)
	})

	test("a caller's own abort ends it without another attempt", async () => {
		const seen = slowOnce()
		const err: unknown = await fetchWithRetry("https://example.test/x", {
			retries: 2,
			signal: AbortSignal.timeout(20),
			timeoutMs: 5000,
		}).catch((err_: unknown) => err_)
		expect(err).toBeInstanceOf(Error)
		expect(seen.calls).toBe(1)
	})
})
