import { describe, expect, test } from "bun:test"
import { reviewImageKeys } from "@/lib/review-platform/missing-images"

const ORIGIN = "https://assets.test"
const HASH_A = "a".repeat(64)
const HASH_B = "b".repeat(64)

describe("reviewImageKeys", () => {
	test("finds unique session image keys from Markdown and media, ignoring external images and videos", () => {
		const content = [
			`![first](${ORIGIN}/sessions/user-1/${HASH_A}.png)`,
			`![again](${ORIGIN}/sessions/user-1/${HASH_A}.png)`,
			"![outside](https://example.com/sessions/user-1/other.png)",
			`[link](${ORIGIN}/sessions/user-1/${HASH_B}.png)`,
		].join("\n")
		expect(reviewImageKeys(content, [`sessions/user-1/${HASH_B}.jpg`, "sessions/user-1/clip.mp4"], ORIGIN)).toEqual([
			`sessions/user-1/${HASH_A}.png`,
			`sessions/user-1/${HASH_B}.jpg`,
		])
	})

	test("returns nothing when a journal has no own-bucket pictures", () => {
		expect(reviewImageKeys("Just words and ![outside](https://example.com/x.png)", [], ORIGIN)).toEqual([])
	})
})
