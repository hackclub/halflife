import { expect, test } from "bun:test"
import { measured } from "./duration"

test("only a finite, positive length is usable", () => {
	expect(measured(12.5)).toBe(12.5)
	for (const seconds of [null, undefined, 0, Number.NaN, Number.POSITIVE_INFINITY]) expect(measured(seconds)).toBeNull()
})
