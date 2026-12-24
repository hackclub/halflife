import "server-only"
import Anthropic from "@anthropic-ai/sdk"
import type { z } from "zod"
import { preview } from "@/lib/text"

/** The model Fabricate's checks use. */
export const CHECK_MODEL = "claude-opus-5-5"

/** A long journal or recording can take Claude minutes to answer. */
const TIMEOUT_MS = 600_000

/** The proxy answers four calls at once, Fabricate's among them, and one that waits there uses up the 50 seconds Orchard's gateway holds it open. So the rest wait here. */
const CALLS_AT_ONCE = 3
let free = CALLS_AT_ONCE
const waiting: (() => void)[] = []

async function inTurn<T>(call: () => Promise<T>): Promise<T> {
	if (free > 0) free--
	else {
		const turn = Promise.withResolvers<void>()
		waiting.push(turn.resolve)
		await turn.promise
	}
	try {
		return await call()
	} finally {
		const start = waiting.shift()
		if (start) start()
		else free++
	}
}

/** Refused, at a limit, or the proxy is down, as it is for a moment on each of Fabricate's deploys. Not 504: that is one call taking too long. */
const UNAVAILABLE: ReadonlySet<number> = new Set([401, 403, 429, 502, 503, 529])

/** Claude can't be reached or won't take more for now, so nothing about the project is at fault and the job tries again on its next run. */
export class ClaudeUnavailableError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "ClaudeUnavailableError"
	}
}

/**
 * Fabricate's Claude proxy when there is one, else the API key.
 *
 * Never the key as a fallback for the proxy, unlike the experience check: these checks read hundreds of hours of recordings, and a proxy at its limit should mean waiting rather than a bill.
 */
function client(): Anthropic | null {
	const proxyUrl = process.env.CLAUDE_PROXY_URL
	if (proxyUrl)
		return new Anthropic({
			apiKey: process.env.CLAUDE_PROXY_PASSWORD || "claude-proxy",
			baseURL: proxyUrl,
			maxRetries: 0,
			timeout: TIMEOUT_MS,
		})
	const apiKey = process.env.ANTHROPIC_API_KEY
	return apiKey ? new Anthropic({ apiKey, maxRetries: 2, timeout: TIMEOUT_MS }) : null
}

export const claudeConfigured = (): boolean => Boolean(process.env.CLAUDE_PROXY_URL || process.env.ANTHROPIC_API_KEY)

export type ContentBlock = Anthropic.Beta.BetaTextBlockParam | Anthropic.Beta.BetaImageBlockParam

export const textBlock = (text: string): ContentBlock => ({ text, type: "text" })

export const jpegBlock = (jpeg: Buffer): ContentBlock => ({
	source: { data: jpeg.toString("base64"), media_type: "image/jpeg", type: "base64" },
	type: "image",
})

/** One question with a structured answer. */
export async function askClaude<T>({
	answer,
	content,
	effort,
	maxTokens,
	schema,
	system,
}: {
	answer: z.ZodType<T>
	content: ContentBlock[]
	effort: "medium" | "high"
	maxTokens: number
	schema: { [_: string]: unknown }
	system: string
}): Promise<T> {
	const claude = client()
	if (!claude) throw new ClaudeUnavailableError("Claude isn't configured")
	let message: Anthropic.Beta.BetaMessage
	try {
		message = await inTurn(() =>
			claude.beta.messages.create({
				betas: ["server-side-fallback-2026-07-01"],
				fallbacks: "default",
				max_tokens: maxTokens,
				messages: [{ content, role: "user" }],
				model: CHECK_MODEL,
				output_config: { effort, format: { schema, type: "json_schema" } },
				system: [{ cache_control: { type: "ephemeral" }, text: system, type: "text" }],
			}),
		)
	} catch (err) {
		// A timeout is this request's own fault, so it is kept as a failure rather than tried for ever.
		const timedOut = err instanceof Anthropic.APIConnectionTimeoutError
		if (timedOut) throw new Error("Claude took too long", { cause: err })
		if (err instanceof Anthropic.APIConnectionError)
			throw new ClaudeUnavailableError(`Claude can't be reached: ${preview(err.message, 200)}`)
		// The proxy restarted partway through a reply it had already started, so what came back is not whole JSON.
		if (err instanceof SyntaxError) throw new ClaudeUnavailableError("Claude's reply was cut off")
		if (err instanceof Anthropic.APIError) {
			const said = `${err.status ?? ""} ${preview(err.message, 300)}`.trim()
			if (typeof err.status === "number" && UNAVAILABLE.has(err.status))
				throw new ClaudeUnavailableError(`Claude refused: ${said}`)
			throw new Error(`Claude failed: ${said}`, { cause: err })
		}
		throw err
	}
	if (message.stop_reason !== "end_turn") throw new Error(`Claude stopped early (${message.stop_reason})`)
	const text = message.content.find(block => block.type === "text")?.text
	if (!text) throw new Error("Claude returned no text")
	return answer.parse(JSON.parse(text))
}
