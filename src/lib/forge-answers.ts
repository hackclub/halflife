import { isRecord } from "@/lib/unknown"

/** Reading what a forge says when it does not simply answer: how long to wait, and what went wrong. Used by lib/forge-write. */

/**
 * How long an answer asks us to wait, in ms, when it is a rate limit that says so.
 *
 * The two forges spell the reset differently and GitHub sends a delay on one header and an epoch second on another, so both are read: `retry-after` as seconds from now, else `x-ratelimit-reset` / `ratelimit-reset` as an epoch.
 */
function retryAfterMs(res: Response): number | null {
	const retryAfter = Number(res.headers.get("retry-after"))
	if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000
	const reset = Number(res.headers.get("x-ratelimit-reset") ?? res.headers.get("ratelimit-reset"))
	if (Number.isFinite(reset) && reset > 0) return reset * 1000 - Date.now()
	return null
}

/**
 * Whether an answer is a rate limit rather than a real refusal, and the shortest wait that could clear it.
 *
 * GitHub answers **403** for both "this token may not do that" and "you have exhausted the quota", so the status alone cannot tell them apart. The headers do: a primary limit leaves `x-ratelimit-remaining` at 0, and a secondary limit – the per-IP, content-creation one a burst of commits trips – arrives with a `retry-after`. A 403 with neither header is the genuine "reconnect your account" case, and returning null here is what sends it down that path.
 */
export function rateLimitWait(res: Response): number | null {
	if (res.status === 429) return Math.max(1000, retryAfterMs(res) ?? 60_000)
	if (res.status !== 403) return null
	const remaining = res.headers.get("x-ratelimit-remaining") ?? res.headers.get("ratelimit-remaining")
	if (remaining === "0") return Math.max(1000, retryAfterMs(res) ?? 60_000)
	const retryAfter = Number(res.headers.get("retry-after"))
	if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.max(1000, retryAfter * 1000)
	return null
}

/** The sentence worth repeating in an error body already read. Shared by the maker's message and the log line, so a 5xx logs its one sentence rather than the raw body. */
export function detailOf(text: string): string | null {
	if (!text) return null

	let message = text
	try {
		const body: unknown = JSON.parse(text)
		if (isRecord(body)) {
			const said = body.message ?? body.error
			if (typeof said === "string") message = said
		}
	} catch {
		// Not JSON: a proxy page or a plain-text error, where the text itself is the only detail there is.
	}

	message = message.replaceAll(/\s+/g, " ").trim()
	// An HTML page has no sentence to quote, and reading a regex tag out of one helps nobody.
	if (!message || /<[a-z!/]/i.test(message)) return null
	return message.length > 200 ? `${message.slice(0, 199)}…` : message
}

/** A thrown error as one log line: its message, and the cause that explains it when there is one. Not the object, whose stack and properties bury that line. */
export function failureText(err: unknown): string {
	if (!(err instanceof Error)) return String(err)
	const cause = err.cause instanceof Error ? `: ${err.cause.message}` : ""
	return `${err.message}${cause}`
}
