import { describe, expect, test } from "bun:test"
import { issuedDesignApprovedFrom } from "@/lib/grant-card-filters"

describe("issued design filter", () => {
	test("reads the two choices the issued tab offers", () => {
		expect(issuedDesignApprovedFrom("approved")).toBe(true)
		expect(issuedDesignApprovedFrom("unapproved")).toBe(false)
	})

	test("reads anything else as no filter", () => {
		expect(issuedDesignApprovedFrom(undefined)).toBeUndefined()
		expect(issuedDesignApprovedFrom("")).toBeUndefined()
		expect(issuedDesignApprovedFrom("draft")).toBeUndefined()
		expect(issuedDesignApprovedFrom("APPROVED")).toBeUndefined()
	})
})
