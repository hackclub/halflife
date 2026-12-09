import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { decryptPII, decryptUserPII, encryptPII, isPiiConfigured, safeDecrypt } from "@/lib/pii"

const originalKey = process.env.PII_ENCRYPTION_KEY
let restoreWarn: () => void = () => {}

beforeEach(() => {
	process.env.PII_ENCRYPTION_KEY = "test-encryption-secret"
})

afterEach(() => {
	restoreWarn()
	if (originalKey === undefined) delete process.env.PII_ENCRYPTION_KEY
	else process.env.PII_ENCRYPTION_KEY = originalKey
})

describe("encryptPII / decryptPII", () => {
	test("round-trips a value through the stored iv:tag:ciphertext form", () => {
		const payload = encryptPII("123 Main St, Springfield")
		expect(payload.split(":")).toHaveLength(3)
		expect(decryptPII(payload)).toBe("123 Main St, Springfield")
	})

	test("round-trips unicode and the empty string", () => {
		expect(decryptPII(encryptPII("José — €100"))).toBe("José — €100")
		expect(decryptPII(encryptPII(""))).toBe("")
	})

	test("the same value encrypts differently each time (fresh IV)", () => {
		const first = encryptPII("same address")
		const second = encryptPII("same address")
		expect(first).not.toBe(second)
		expect(decryptPII(first)).toBe("same address")
		expect(decryptPII(second)).toBe("same address")
	})

	test("a tampered ciphertext fails authentication rather than decrypting", () => {
		const [iv, tag] = encryptPII("123 Main St").split(":")
		const forged = Buffer.from("completely different address").toString("base64")
		expect(() => decryptPII(`${iv}:${tag}:${forged}`)).toThrow()
	})

	test("a payload encrypted under another key does not decrypt", () => {
		const payload = encryptPII("123 Main St")
		process.env.PII_ENCRYPTION_KEY = "a-different-secret"
		expect(() => decryptPII(payload)).toThrow()
	})

	test("malformed payloads are refused", () => {
		expect(() => decryptPII("not-a-payload")).toThrow("Malformed PII payload")
		expect(() => decryptPII("only:two")).toThrow("Malformed PII payload")
		expect(() => decryptPII("")).toThrow("Malformed PII payload")
	})

	test("without a configured key, encrypting and decrypting refuse rather than using a stand-in", () => {
		delete process.env.PII_ENCRYPTION_KEY
		expect(isPiiConfigured()).toBe(false)
		expect(() => encryptPII("123 Main St")).toThrow("PII_ENCRYPTION_KEY is not set")
	})

	test("isPiiConfigured reads the environment as it stands", () => {
		expect(isPiiConfigured()).toBe(true)
	})
})

describe("safeDecrypt", () => {
	test("missing values come back null, never a throw", () => {
		expect(safeDecrypt(null)).toBeNull()
		expect(safeDecrypt(undefined)).toBeNull()
		expect(safeDecrypt("")).toBeNull()
	})

	test("a corrupt column comes back null with a warning, so one bad field cannot sink the record", () => {
		const spy = spyOn(console, "warn").mockImplementation(() => undefined)
		restoreWarn = () => spy.mockRestore()
		expect(safeDecrypt("corrupt:payload:here")).toBeNull()
	})

	test("a good payload decrypts", () => {
		expect(safeDecrypt(encryptPII("Apt 4B"))).toBe("Apt 4B")
	})
})

describe("decryptUserPII", () => {
	test("each encrypted column lands on its own field", () => {
		expect(
			decryptUserPII({
				encryptedAddressCity: encryptPII("Springfield"),
				encryptedAddressCountry: encryptPII("US"),
				encryptedAddressLine2: encryptPII("Apt 4B"),
				encryptedAddressState: encryptPII("IL"),
				encryptedAddressStreet: encryptPII("123 Main St"),
				encryptedAddressZip: encryptPII("62701"),
				encryptedBirthday: encryptPII("2010-05-17"),
				encryptedPhone: encryptPII("+1 555 0100"),
			}),
		).toEqual({
			birthday: "2010-05-17",
			city: "Springfield",
			country: "US",
			line1: "123 Main St",
			line2: "Apt 4B",
			phone: "+1 555 0100",
			state: "IL",
			zip: "62701",
		})
	})

	test("absent columns decrypt to null fields", () => {
		expect(decryptUserPII({})).toEqual({
			birthday: null,
			city: null,
			country: null,
			line1: null,
			line2: null,
			phone: null,
			state: null,
			zip: null,
		})
	})
})
