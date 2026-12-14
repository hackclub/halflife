import { describe, expect, test } from "bun:test"
import { secretsMatch } from "@/lib/secrets"

describe("secretsMatch", () => {
	test("matches only the same secret", () => {
		expect(secretsMatch("s3cret-token", "s3cret-token")).toBe(true)
		expect(secretsMatch("s3cret-token", "s3cret-tokem")).toBe(false)
		expect(secretsMatch("s3cret-token", "short")).toBe(false)
	})

	test("never matches a missing or empty presented value", () => {
		expect(secretsMatch("s3cret-token", null)).toBe(false)
		expect(secretsMatch("s3cret-token", undefined)).toBe(false)
		expect(secretsMatch("s3cret-token", "")).toBe(false)
	})

	test("an unset expected secret is never agreed with", () => {
		expect(secretsMatch("", "")).toBe(false)
		expect(secretsMatch("", "anything")).toBe(false)
	})
})
