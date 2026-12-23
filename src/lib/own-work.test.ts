import { expect, test } from "bun:test"
import { assertNotOwn } from "@/lib/own-work"

test("the owner is refused, while another member of staff and a job with no actor pass", () => {
	expect(() => assertNotOwn("maker-1", "maker-1", "You cannot decide your own order")).toThrow(
		"You cannot decide your own order",
	)
	expect(() => assertNotOwn("maker-1", "staff-1", "no")).not.toThrow()
	expect(() => assertNotOwn("maker-1", null, "no")).not.toThrow()
})
