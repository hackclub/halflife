/** Whether a user-supplied string is a link a browser may be sent to: an absolute http(s) URL. Everything else (script schemes, schemeless text, junk) is display text, never an href. */
export function isSafeUrl(url: string | null | undefined): url is string {
	if (!url) return false
	try {
		const parsed = new URL(url)
		return parsed.protocol === "http:" || parsed.protocol === "https:"
	} catch {
		return false
	}
}
