import { describe, expect, test } from "bun:test"
import { playableUrlMissing } from "@/lib/airtable/unified-overrides"
import { Phase } from "@/lib/enums"

describe("playableUrlMissing", () => {
	test("a build with no playable URL is missing one", () => {
		expect(playableUrlMissing(Phase.BUILD, "")).toBe(true)
		expect(playableUrlMissing(Phase.BUILD, "   ")).toBe(true)
	})

	test("a build with a playable URL is not missing one", () => {
		expect(playableUrlMissing(Phase.BUILD, "https://bucket.example.test/posts/demo.mp4")).toBe(false)
	})

	test("a design never misses one: its playable URL is its repo", () => {
		expect(playableUrlMissing(Phase.DESIGN, "")).toBe(false)
		expect(playableUrlMissing(Phase.DESIGN, "https://github.com/maker/project")).toBe(false)
	})
})
