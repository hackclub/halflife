import { describe, expect, test } from "bun:test"
import { npsSubmitSchema, npsTextsSubmitSchema } from "@/lib/schemas/nps"

describe("npsSubmitSchema", () => {
	test("accepts a score alone", () => {
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: 9 }).success).toBe(true)
	})

	test("accepts a zero score – 0 is an answer, not an absence", () => {
		const parsed = npsSubmitSchema.safeParse({ howLikelyRecommend: 0 })
		expect(parsed.success).toBe(true)
	})

	test("accepts a full response", () => {
		const parsed = npsSubmitSchema.safeParse({
			howDoingWell: "The trail is great",
			howHear: "A friend from school",
			howImprove: "Nothing at all, honestly",
			howLikelyRecommend: 10,
		})
		expect(parsed.success).toBe(true)
	})

	test("rejects a text answer under the minimum, once trimmed", () => {
		expect(npsSubmitSchema.safeParse({ howDoingWell: "Great", howLikelyRecommend: 9 }).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howImprove: "   short   ", howLikelyRecommend: 9 }).success).toBe(false)
	})

	test("accepts a blank text answer beside a long one", () => {
		expect(npsSubmitSchema.safeParse({ howDoingWell: "", howLikelyRecommend: 9 }).success).toBe(true)
		expect(npsSubmitSchema.safeParse({ howDoingWell: "   ", howLikelyRecommend: 9 }).success).toBe(true)
	})

	test("rejects a missing score", () => {
		expect(npsSubmitSchema.safeParse({ howDoingWell: "Great" }).success).toBe(false)
	})

	test("rejects out-of-range scores", () => {
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: -1 }).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: 11 }).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: 7.5 }).success).toBe(false)
	})
})

describe("npsTextsSubmitSchema", () => {
	test("accepts an empty follow-up – nothing to add still counts as sent", () => {
		expect(npsTextsSubmitSchema.safeParse({}).success).toBe(true)
	})

	test("accepts partial answers", () => {
		expect(npsTextsSubmitSchema.safeParse({ howHear: "A friend from school" }).success).toBe(true)
	})

	test("accepts a revised score alongside the texts", () => {
		expect(npsTextsSubmitSchema.safeParse({ howHear: "A friend from school", howLikelyRecommend: 9 }).success).toBe(
			true,
		)
	})

	test("rejects a short answer, even when another answer is long enough", () => {
		expect(npsTextsSubmitSchema.safeParse({ howDoingWell: "The trail is great", howImprove: "Faster" }).success).toBe(
			false,
		)
	})

	test("accepts an answer of exactly the minimum", () => {
		expect(npsTextsSubmitSchema.safeParse({ howDoingWell: "1234567890" }).success).toBe(true)
	})

	test("rejects out-of-range scores", () => {
		expect(npsTextsSubmitSchema.safeParse({ howLikelyRecommend: -1 }).success).toBe(false)
		expect(npsTextsSubmitSchema.safeParse({ howLikelyRecommend: 11 }).success).toBe(false)
		expect(npsTextsSubmitSchema.safeParse({ howLikelyRecommend: 7.5 }).success).toBe(false)
	})
})
