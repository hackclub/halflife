import { describe, expect, test } from "bun:test"
import { isVendorArchived, vendorSlug } from "@/lib/shop-vendors"

describe("vendorSlug", () => {
	test("a name becomes a lowercase key of hyphens", () => {
		expect(vendorSlug("DigiKey")).toBe("digikey")
		expect(vendorSlug("Amazon.de")).toBe("amazon-de")
		expect(vendorSlug("  Mouser  Electronics ")).toBe("mouser-electronics")
	})

	test("accents fold away rather than becoming separators", () => {
		expect(vendorSlug("Café Électronique")).toBe("cafe-electronique")
	})

	test("a name with nothing to keep still gets a usable key", () => {
		expect(vendorSlug("!!!")).toBe("vendor")
	})
})

describe("isVendorArchived", () => {
	test("only a set timestamp counts as archived", () => {
		expect(isVendorArchived("2026-12-04T00:00:00.000")).toBe(true)
		expect(isVendorArchived(null)).toBe(false)
		expect(isVendorArchived(undefined)).toBe(false)
	})
})
