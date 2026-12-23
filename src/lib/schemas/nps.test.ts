import { describe, expect, test } from "bun:test"
import { npsSubmitSchema } from "@/lib/schemas/nps"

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

	test("accepts a text alone, of exactly the minimum", () => {
		expect(npsSubmitSchema.safeParse({ howDoingWell: "1234567890" }).success).toBe(true)
	})

	test("rejects a form with nothing in it", () => {
		expect(npsSubmitSchema.safeParse({}).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howDoingWell: "  ", howImprove: null }).success).toBe(false)
	})

	test("rejects out-of-range scores", () => {
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: -1 }).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: 11 }).success).toBe(false)
		expect(npsSubmitSchema.safeParse({ howLikelyRecommend: 7.5 }).success).toBe(false)
	})
})
