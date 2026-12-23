import { expect, test } from "bun:test"
import { isProxiedMediaUrl } from "@/lib/media-hosts"

test("covers the bucket and Lapse's delivery hosts", () => {
	expect(isProxiedMediaUrl("https://halflife.hackclub-assets.com/sessions/u/a.png")).toBe(true)
	expect(isProxiedMediaUrl("https://lapse-hackclub.link/a.mp4")).toBe(true)
	expect(isProxiedMediaUrl("https://cdn.lapse-hackclub.link/a.mp4")).toBe(true)
	expect(isProxiedMediaUrl("https://lookout.hackclub.com/a.mp4")).toBe(true)
})

test("refuses look-alike hosts, other schemes, ports and credentials", () => {
	expect(isProxiedMediaUrl("https://evil-lapse-hackclub.link/a")).toBe(false)
	expect(isProxiedMediaUrl("https://lapse-hackclub.link.evil.example/a")).toBe(false)
	expect(isProxiedMediaUrl("http://lapse-hackclub.link/a")).toBe(false)
	expect(isProxiedMediaUrl("https://lapse-hackclub.link:8443/a")).toBe(false)
	expect(isProxiedMediaUrl("https://u:p@lapse-hackclub.link/a")).toBe(false)
	expect(isProxiedMediaUrl("not a url")).toBe(false)
})
