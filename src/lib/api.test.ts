import { describe, expect, test } from "bun:test"
import { cappedRequest } from "@/lib/api"

describe("cappedRequest", () => {
	test("passes a bodyless method through untouched", async () => {
		const request = new Request("https://example.test/x")
		expect(await cappedRequest(request, 10)).toBe(request)
	})

	test("rebuilds a request under the cap with its body and headers intact", async () => {
		const request = new Request("https://example.test/x", {
			body: JSON.stringify({ hello: "world" }),
			headers: { "content-type": "application/json", "x-test": "kept" },
			method: "POST",
		})
		const capped = await cappedRequest(request, 1024)
		expect(capped).not.toBeNull()
		expect(capped?.method).toBe("POST")
		expect(capped?.headers.get("x-test")).toBe("kept")
		expect(await capped?.json()).toEqual({ hello: "world" })
	})

	test("refuses a chunked body past the cap, streamed pieces counted as they arrive", async () => {
		const encoder = new TextEncoder()
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(encoder.encode("x".repeat(600)))
				controller.enqueue(encoder.encode("x".repeat(600)))
				controller.close()
			},
		})
		// Streams need duplex outside Bun; harmless there, required on Node. Named in the type because Bun's
		// RequestInit does not list it, and an inline literal would be an excess-property error.
		const init: RequestInit & { duplex: string } = {
			body,
			duplex: "half",
			headers: { "content-type": "application/json" },
			method: "POST",
		}
		const request = new Request("https://example.test/x", init)
		expect(await cappedRequest(request, 1024)).toBeNull()
	})
})
