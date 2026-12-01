import { describe, expect, test } from "bun:test"
import { npsRoundKey, npsRoundLabel, npsStateOf } from "@/lib/nps"

describe("npsRoundKey", () => {
	test("keys an answer by its round and id, so a round answers once per person", () => {
		expect(npsRoundKey(2, "abc")).toBe("2:abc")
		expect(npsRoundKey(1, "rec123")).toBe("1:rec123")
		expect(npsRoundKey(2, "abc")).not.toBe(npsRoundKey(1, "abc"))
	})
})

describe("npsRoundLabel", () => {
	test("names the round as the table's select does", () => {
		expect(npsRoundLabel(2)).toBe("Round 2")
	})
})

describe("npsStateOf", () => {
	const none = { howDoingWell: null, howImprove: null, score: null }

	test("nothing answered when there is no row", () => {
		expect(npsStateOf(null)).toEqual({ score: null, textsDone: false })
	})

	test("a score alone has answered the first step, and the follow-up is still due", () => {
		expect(npsStateOf({ ...none, score: 7 })).toEqual({ score: 7, textsDone: false })
	})

	test("a score of 0 still counts as answered", () => {
		expect(npsStateOf({ ...none, score: 0 })).toEqual({ score: 0, textsDone: false })
	})

	test("either text answer finishes the follow-up", () => {
		expect(npsStateOf({ ...none, howDoingWell: "The trail", score: 9 })).toEqual({ score: 9, textsDone: true })
		expect(npsStateOf({ ...none, howImprove: "Faster review", score: 9 })).toEqual({ score: 9, textsDone: true })
	})

	test("whitespace alone is not feedback", () => {
		expect(npsStateOf({ ...none, howDoingWell: "   ", howImprove: "\n", score: 9 })).toEqual({
			score: 9,
			textsDone: false,
		})
	})

	test("a score that is not a number is not an answer", () => {
		expect(npsStateOf({ ...none, score: "9" })).toEqual({ score: null, textsDone: false })
	})
})
