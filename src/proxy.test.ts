import { describe, expect, test } from "bun:test"
import { config } from "./proxy"

/**
 * The matcher is the only thing deciding which routes Next buffers through the proxy, and that buffering stops at 10 MB. A route missing from the exclusions gets its body truncated there, which for a multipart upload loses the closing boundary and reads as "Expected a multipart form" – the save-journal-images zip (up to 100 MB) hit exactly that.
 */
const matchesProxy = new RegExp(`^${config.matcher?.[0] ?? ""}$`)

describe("proxy matcher", () => {
	test("leaves the large-body upload routes unbuffered", () => {
		expect(matchesProxy.test("/api/journal-recovery")).toBeFalse()
		expect(matchesProxy.test("/api/upload")).toBeFalse()
		expect(matchesProxy.test("/api/handoff/upload")).toBeFalse()
	})

	test("still runs on the save page and the RPC routes", () => {
		expect(matchesProxy.test("/save-journal-images")).toBeTrue()
		expect(matchesProxy.test("/api/rpc/routers.list")).toBeTrue()
	})
})
