import { expect, test } from "bun:test"
import { readXt, XtError } from "@/components/review/hurt/viewers/parasolid/xt"

test("refuses a text file whose string length runs backwards", () => {
	const text = "T1 X9 SCH_1_2_3200 0 999 1000000000000 1 X4 1 2 -7 "
	expect(() => readXt(new TextEncoder().encode(text))).toThrow(XtError)
})
