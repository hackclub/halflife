import { describe, expect, test } from "bun:test"
import { CoinBucket, splitDebit } from "@/lib/currency"

const pots = (spendable: number, banked: number) => ({ banked, spendable, total: spendable + banked })

describe("splitDebit", () => {
	test("takes spendable coins first, then banked", () => {
		expect(splitDebit(pots(5, 20), 12)).toEqual({
			parts: [
				{ amount: 5, bucket: CoinBucket.SPENDABLE },
				{ amount: 7, bucket: CoinBucket.BANKED },
			],
			short: 0,
		})
		expect(splitDebit(pots(12, 20), 12).parts).toEqual([{ amount: 12, bucket: CoinBucket.SPENDABLE }])
	})

	test("a free purchase touches no pot", () => {
		expect(splitDebit(pots(5, 5), 0)).toEqual({ parts: [], short: 0 })
	})

	test("says what is missing, and leaves a negative pot alone", () => {
		expect(splitDebit(pots(3, 2), 9).short).toBe(4)
		expect(splitDebit(pots(20, -5), 18)).toEqual({ parts: [{ amount: 18, bucket: CoinBucket.SPENDABLE }], short: 0 })
		expect(splitDebit(pots(-5, 20), 21)).toEqual({ parts: [{ amount: 20, bucket: CoinBucket.BANKED }], short: 1 })
	})
})
