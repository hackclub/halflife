import { expect, test } from "bun:test"
import { deflateSync } from "node:zlib"
import { inflateTo } from "@/components/review/hurt/viewers/office/inflate"

test("reads a stream that fills its declared size", async () => {
	const data = new Uint8Array(100_000).fill(7)
	expect(await inflateTo(deflateSync(data), data.length)).toEqual(data)
})

test("does not reserve a declared size its stream could never fill", async () => {
	const out = await inflateTo(deflateSync("hi"), 512 * 1024 * 1024)
	expect(out.length).toBeLessThan(1024 * 1024)
	expect(new TextDecoder().decode(out.subarray(0, 2))).toBe("hi")
})
