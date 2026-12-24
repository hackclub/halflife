import { describe, expect, test } from "bun:test"
import { lookupTerms } from "@/lib/grant-card-lookup"

describe("lookupTerms", () => {
	test("keeps an email whole, trimmed", () => {
		expect(lookupTerms("  Person@Example.com ")).toEqual({ email: "Person@Example.com", ids: [], orderNumber: null })
	})

	test("reads an HCB grant link, or its cdg_ id, as the bare grant id", () => {
		expect(lookupTerms("https://hcb.hackclub.com/grants/cdg_abc123").ids).toEqual(["abc123"])
		expect(lookupTerms("https://hcb.hackclub.com/grants/abc123").ids).toEqual(["abc123"])
		expect(lookupTerms("cdg_abc123")).toEqual({ email: null, ids: ["abc123"], orderNumber: null })
	})

	test("takes the id out of a project or user link, and an order out of a fulfillment link", () => {
		expect(lookupTerms("https://halflife.hackclub.com/projects/cmproject1").ids).toEqual(["cmproject1"])
		expect(lookupTerms("https://halflife.hackclub.com/admin/users/cmuser1?tab=grant-cards").ids).toEqual(["cmuser1"])
		expect(lookupTerms("https://halflife.hackclub.com/projects/cmproject1/journal").ids).toEqual(["cmproject1"])
		expect(lookupTerms("https://halflife.hackclub.com/admin/fulfillment?order=cmorder1").ids[0]).toBe("cmorder1")
	})

	test("reads a bare order number, with or without #", () => {
		expect(lookupTerms("#34")).toEqual({ email: null, ids: [], orderNumber: 34 })
		expect(lookupTerms("34")).toEqual({ email: null, ids: [], orderNumber: 34 })
	})

	test("a number too long for an order names nothing", () => {
		expect(lookupTerms("99999999999")).toEqual({ email: null, ids: [], orderNumber: null })
	})

	test("keeps a bare id as it is, and has nothing for an empty value", () => {
		expect(lookupTerms(" cmcard1 ")).toEqual({ email: null, ids: ["cmcard1"], orderNumber: null })
		expect(lookupTerms("   ")).toEqual({ email: null, ids: [], orderNumber: null })
	})
})
