import { describe, expect, test } from "bun:test"
import { contentHashFromName, keyFromStoredReference, keysInMarkdown, parseObjectKey } from "@/lib/uploads/referenced"

const ORIGIN = "https://halflife.hackclub-assets.com"
const HASH = "a".repeat(64)

describe("parseObjectKey", () => {
	test("reads folder, owner and name from a minted key", () => {
		expect(parseObjectKey(`sessions/user-1/${HASH}.png`)).toEqual({
			folder: "sessions",
			name: `${HASH}.png`,
			userId: "user-1",
		})
	})

	test("refuses nested paths, unknown folders and short keys", () => {
		expect(parseObjectKey(`sessions/user-1/extra/${HASH}.png`)).toBeNull()
		expect(parseObjectKey(`elsewhere/user-1/${HASH}.png`)).toBeNull()
		expect(parseObjectKey("sessions/user-1")).toBeNull()
		expect(parseObjectKey("")).toBeNull()
	})
})

describe("contentHashFromName", () => {
	test("takes the hash from a content-named picture and nothing from a uuid name", () => {
		expect(contentHashFromName(`${HASH}.png`)).toBe(HASH)
		expect(contentHashFromName("A".repeat(64))).toBe(HASH)
		expect(contentHashFromName("4f2c9d4e-1234-5678-9abc-def012345678.mp4")).toBeNull()
	})
})

describe("keyFromStoredReference", () => {
	test("keeps bare keys and reads keys out of our public URLs", () => {
		expect(keyFromStoredReference(`covers/user-1/${HASH}.png`, ORIGIN)).toBe(`covers/user-1/${HASH}.png`)
		expect(keyFromStoredReference(`${ORIGIN}/shop/user-1/image.png`, ORIGIN)).toBe("shop/user-1/image.png")
		expect(keyFromStoredReference(`${ORIGIN}/sessions/user-1/${HASH}.png?x=1#y`, `${ORIGIN}/`)).toBe(
			`sessions/user-1/${HASH}.png`,
		)
	})

	test("ignores blank values and other hosts", () => {
		expect(keyFromStoredReference(null, ORIGIN)).toBeNull()
		expect(keyFromStoredReference("   ", ORIGIN)).toBeNull()
		expect(keyFromStoredReference("https://example.com/sessions/user-1/x.png", ORIGIN)).toBeNull()
	})
})

describe("keysInMarkdown", () => {
	test("finds each bucket URL in a journal once and ignores outside hosts", () => {
		const content = [
			`![one](${ORIGIN}/sessions/user-1/${HASH}.png)`,
			`![again](${ORIGIN}/sessions/user-1/${HASH}.png)`,
			`![two](${ORIGIN}/sessions/user-1/${"b".repeat(64)}.jpg)`,
			"![outside](https://example.com/sessions/user-1/x.png)",
		].join("\n")
		expect(keysInMarkdown(content, ORIGIN)).toEqual([
			`sessions/user-1/${HASH}.png`,
			`sessions/user-1/${"b".repeat(64)}.jpg`,
		])
	})
})
