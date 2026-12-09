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
})
