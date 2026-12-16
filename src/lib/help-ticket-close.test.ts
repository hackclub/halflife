import { describe, expect, test } from "bun:test"
import { closeReasonLabel, isStaffCloseReason } from "@/lib/help-ticket-close"

describe("closeReasonLabel", () => {
	test("labels each stored reason, and reads a null reason as answered", () => {
		expect(closeReasonLabel("answered")).toBe("Answered")
		expect(closeReasonLabel("superseded")).toBe("Superseded")
		expect(closeReasonLabel("stale")).toBe("Stale")
		expect(closeReasonLabel("helped")).toBe("Helped")
		expect(closeReasonLabel(null)).toBe("Answered")
	})
})

describe("isStaffCloseReason", () => {
	test("is true only for the two reasons staff choose", () => {
		expect(isStaffCloseReason("superseded")).toBe(true)
		expect(isStaffCloseReason("stale")).toBe(true)
		expect(isStaffCloseReason("helped")).toBe(true)
		expect(isStaffCloseReason("answered")).toBe(false)
		expect(isStaffCloseReason(null)).toBe(false)
	})
})
