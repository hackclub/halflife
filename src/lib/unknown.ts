/** A value that can be read by key, once checked rather than asserted. */
export function isRecord(value: unknown): value is { [key: string]: unknown } {
	return typeof value === "object" && value !== null
}

/** A response body as JSON, or null when it is not JSON: a proxy's HTML page, an empty body, a truncated stream. The one spelling of this read instead of the copy pasted at every fetch site. */
export async function jsonOrNull(res: Response): Promise<unknown> {
	try {
		return await res.json()
	} catch {
		return null
	}
}
