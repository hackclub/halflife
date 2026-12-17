import { describe, expect, test } from "bun:test"
import { zipSync } from "fflate"
import {
	classifyRecoveredEntry,
	coinsAwardedForRecovery,
	extractZipEntries,
	hashFromEntryName,
	MAX_RECOVERED_IMAGE_BYTES,
	planDestinations,
	recoveryBonusAwarded,
	sha256Hex,
} from "@/lib/journal-recovery"

// A 1x1 transparent PNG: the smallest honest picture the sniff accepts.
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
	"base64",
)
const PNG_HASH = sha256Hex(PNG)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const JPEG_HASH = sha256Hex(JPEG)

describe("hashFromEntryName", () => {
	test("reads the hash and extension the recovery script names its matches with, in any folder", () => {
		expect(hashFromEntryName(`${PNG_HASH}.png`)).toEqual({ ext: "png", hash: PNG_HASH })
		expect(hashFromEntryName(`lost-journal-matches/${PNG_HASH.toUpperCase()}.JPEG`)).toEqual({
			ext: "jpeg",
			hash: PNG_HASH,
		})
		expect(hashFromEntryName("matches.json")).toBeNull()
		expect(hashFromEntryName("photo.png")).toBeNull()
	})
})

describe("classifyRecoveredEntry", () => {
	test("accepts a picture whose bytes hash to its filename", () => {
		expect(classifyRecoveredEntry(`${PNG_HASH}.png`, PNG)).toEqual({
			image: { bytes: PNG, contentType: "image/png", ext: "png", hash: PNG_HASH, name: `${PNG_HASH}.png` },
			kind: "image",
		})
		expect(classifyRecoveredEntry(`folder/${JPEG_HASH}.jpg`, JPEG)).toMatchObject({
			image: { contentType: "image/jpeg", ext: "jpg", hash: JPEG_HASH },
			kind: "image",
		})
	})

	test("refuses bytes that do not match the hash they arrived under", () => {
		const other = "0".repeat(64)
		const result = classifyRecoveredEntry(`${other}.png`, PNG)
		expect(result.kind).toBe("skip")
		if (result.kind === "skip") expect(result.reason).toContain("do not match")
	})

	test("refuses a name that lies about the bytes, and files that are not pictures at all", () => {
		expect(classifyRecoveredEntry(`${JPEG_HASH}.png`, JPEG).kind).toBe("skip")
		const notImage = classifyRecoveredEntry(`${sha256Hex(Buffer.from("hello"))}.png`, Buffer.from("hello"))
		expect(notImage.kind).toBe("skip")
		if (notImage.kind === "skip") expect(notImage.reason).toContain("does not look like")
		expect(classifyRecoveredEntry("notes.txt", Buffer.from("hello"))).toMatchObject({ kind: "skip" })
		expect(classifyRecoveredEntry("folder/", Buffer.alloc(0))).toMatchObject({ kind: "skip" })
	})

	test("reads the manifest for the project names it carries, and nothing from a malformed one", () => {
		const manifest = Buffer.from(JSON.stringify([{ hash: PNG_HASH, projects: ["PixxCraft"] }, { nope: true }]))
		expect(classifyRecoveredEntry("matches.json", manifest)).toEqual({
			kind: "manifest",
			manifest: [{ hash: PNG_HASH, projects: ["PixxCraft"] }],
			name: "matches.json",
		})
		expect(classifyRecoveredEntry("matches.json", Buffer.from("not json"))).toMatchObject({ manifest: [] })
	})
})

describe("extractZipEntries", () => {
	test("lifts entries out of a zip the recovery script's writer produces, folders and all", () => {
		const manifest = Buffer.from(JSON.stringify([{ hash: PNG_HASH, projects: ["PixxCraft"] }]))
		const zip = zipSync({ [`${PNG_HASH}.png`]: PNG, "matches.json": manifest })
		const { entries, skipped } = extractZipEntries(zip)
		expect(skipped).toEqual([])
		expect(entries.map(entry => entry.name).toSorted()).toEqual([`${PNG_HASH}.png`, "matches.json"])
		expect(entries.find(entry => entry.name.endsWith(".png"))?.data.equals(PNG)).toBe(true)
	})

	test("refuses an entry over the image cap by its declared size, keeping the rest", () => {
		const big = Buffer.alloc(MAX_RECOVERED_IMAGE_BYTES + 1)
		const zip = zipSync({ [`${PNG_HASH}.png`]: PNG, "big.png": big })
		const { entries, skipped } = extractZipEntries(zip)
		expect(entries.map(entry => entry.name)).toEqual([`${PNG_HASH}.png`])
		expect(skipped).toEqual([{ name: "big.png", reason: `That image is over ${MAX_RECOVERED_IMAGE_BYTES} bytes` }])
	})

	test("is not a zip when the bytes are not one", () => {
		expect(() => extractZipEntries(Buffer.from("definitely not a zip"))).toThrow("not a readable zip")
		expect(() => extractZipEntries(Buffer.alloc(0))).toThrow("not a readable zip")
	})
})

describe("coinsAwardedForRecovery", () => {
	test("credits one coin per ten distinct pictures, on the cumulative count", () => {
		expect(coinsAwardedForRecovery(0, 0)).toBe(0)
		expect(coinsAwardedForRecovery(0, 9)).toBe(0)
		expect(coinsAwardedForRecovery(0, 10)).toBe(1)
		expect(coinsAwardedForRecovery(0, 25)).toBe(2)
		// One at a time lands on the same coins as one zip: the tenth picture earns it, whenever it arrives.
		expect(coinsAwardedForRecovery(9, 1)).toBe(1)
		expect(coinsAwardedForRecovery(10, 9)).toBe(0)
		expect(coinsAwardedForRecovery(19, 2)).toBe(1)
		expect(coinsAwardedForRecovery(20, 10)).toBe(1)
	})
})

describe("planDestinations", () => {
	const image = { ext: "png", hash: PNG_HASH }

	test("restores to every journal key that points at these bytes, deduped", () => {
		const keyA = `sessions/user-a/${PNG_HASH}.png`
		const keyB = `sessions/user-b/${PNG_HASH}.jpg`
		expect(
			planDestinations(
				image,
				[
					{ key: keyA, projectTitle: "PixxCraft" },
					{ key: keyA, projectTitle: "PixxCraft" },
					{ key: keyB, projectTitle: null },
					{ key: `sessions/user-a/${"0".repeat(64)}.png`, projectTitle: "Other" },
					{ key: `posts/user-a/${PNG_HASH}.mp4`, projectTitle: "Reel" },
				],
				"user-me",
			),
		).toEqual([
			{ key: keyA, ownerId: "user-a", projectTitle: "PixxCraft", via: "journal" },
			{ key: keyB, ownerId: "user-b", projectTitle: null, via: "journal" },
		])
	})

	test("falls back to the uploader's own sessions folder when no journal points at the picture", () => {
		expect(planDestinations(image, [], "user-me")).toEqual([
			{ key: `sessions/user-me/${PNG_HASH}.png`, ownerId: "user-me", projectTitle: null, via: "uploads" },
		])
	})
})

describe("recoveryBonusAwarded", () => {
	test("fires once, when the cumulative distinct count passes one picture", () => {
		expect(recoveryBonusAwarded(0, 0)).toBe(false)
		expect(recoveryBonusAwarded(0, 1)).toBe(false)
		expect(recoveryBonusAwarded(0, 2)).toBe(true)
		expect(recoveryBonusAwarded(0, 10)).toBe(true)
		// Arriving piecemeal earns it on the second distinct picture, whenever that is.
		expect(recoveryBonusAwarded(1, 1)).toBe(true)
		// Re-uploading already-credited pictures (no fresh distinct) never re-earns it.
		expect(recoveryBonusAwarded(1, 0)).toBe(false)
		expect(recoveryBonusAwarded(2, 0)).toBe(false)
		expect(recoveryBonusAwarded(2, 5)).toBe(false)
		expect(recoveryBonusAwarded(10, 10)).toBe(false)
	})
})
