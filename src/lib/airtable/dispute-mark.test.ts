import { describe, expect, test } from "bun:test"
import { disputeMarkFor } from "@/lib/airtable/dispute-mark"

const raised = new Date("2026-11-20T10:00:00.000Z")
const closed = new Date("2026-11-21T10:00:00.000Z")

describe("disputeMarkFor", () => {
	test("an open dispute reads Open, dated when the maker raised it", () => {
		expect(disputeMarkFor({ createdAt: raised, outcome: null, resolvedAt: null })).toEqual({
			raisedAt: raised,
			status: "Open",
		})
	})

	test("a dispute closed with the decision left standing reads Stood", () => {
		expect(disputeMarkFor({ createdAt: raised, outcome: "stood", resolvedAt: closed })).toEqual({
			raisedAt: raised,
			status: "Stood",
		})
	})

	test("a dispute returned for changes reads Returned", () => {
		expect(disputeMarkFor({ createdAt: raised, outcome: "returned", resolvedAt: closed })).toEqual({
			raisedAt: raised,
			status: "Returned",
		})
	})

	test("a dispute closed as superseded reads Superseded", () => {
		expect(disputeMarkFor({ createdAt: raised, outcome: "superseded", resolvedAt: closed })).toEqual({
			raisedAt: raised,
			status: "Superseded",
		})
	})

	test("a dispute a reviewer upheld reads Upheld", () => {
		expect(disputeMarkFor({ createdAt: raised, outcome: "upheld", resolvedAt: closed })).toEqual({
			raisedAt: raised,
			status: "Upheld",
		})
	})
})
