import { describe, expect, test } from "bun:test"
import { findDisputedReview } from "@/lib/review-state"

const review = (result: string, day: number, pass = "FINAL") => ({
	createdAt: new Date(Date.UTC(2026, 0, day)),
	pass,
	result,
})

describe("findDisputedReview", () => {
	const opened = new Date(Date.UTC(2026, 0, 10))

	test("takes the newest final non-approval made before the dispute opened", () => {
		const disputed = review("REJECTED", 5)
		const reviews = [
			review("RETURNED", 12),
			review("APPROVED", 8),
			review("RETURNED", 7, "FIRST"),
			review("RETURNED", 2),
			disputed,
		]
		expect(findDisputedReview(reviews, opened)).toBe(disputed)
	})

	test("finds nothing when no such decision exists", () => {
		expect(findDisputedReview([review("APPROVED", 3)], opened)).toBeUndefined()
	})
})
