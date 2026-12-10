import { describe, expect, test } from "bun:test"
import { isOwnHostUrl } from "@/lib/origin"

describe("isOwnHostUrl", () => {
	test("names an absolute URL at a host we serve, trailing dot included", () => {
		expect(isOwnHostUrl("https://halflife.hackclub.com/api/integrations/hcb/callback?code=x")).toBe(true)
		expect(isOwnHostUrl("http://half-life.k.hackclub.dev./signed-out")).toBe(true)
	})

	test("names a protocol-relative URL at our host", () => {
		expect(isOwnHostUrl("//halflife.hackclub.com/anything")).toBe(true)
	})

	test("leaves other hosts, relative paths and data URIs alone", () => {
		expect(isOwnHostUrl("https://github.com/user-attachments/assets/abc")).toBe(false)
		expect(isOwnHostUrl("https://halflife.hackclub.com.evil.example/x")).toBe(false)
		expect(isOwnHostUrl("/dashboard")).toBe(false)
		expect(isOwnHostUrl("data:image/png;base64,AAAA")).toBe(false)
		expect(isOwnHostUrl("not a url")).toBe(false)
	})
})
