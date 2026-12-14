/** A value that can be read by key, once checked rather than asserted. */
export function isRecord(value: unknown): value is { [key: string]: unknown } {
	return typeof value === "object" && value !== null
}

/**
 * The same, excluding arrays.
 *
 * A JSON body that is an array is not the object a caller is about to read fields off, and `isRecord`
 * (which includes arrays, for the callers that accept either) would wave it through to a confusing
 * `undefined` per field instead of the caller's not-an-object answer.
 */
export function isRecordObject(value: unknown): value is { [_: string]: unknown } {
	return isRecord(value) && !Array.isArray(value)
}

/** A response body as JSON, or null when it is not JSON: a proxy's HTML page, an empty body, a truncated stream. The one spelling of this read instead of the copy pasted at every fetch site. */
export async function jsonOrNull(res: Response): Promise<unknown> {
	try {
		return await res.json()
	} catch {
		return null
	}
}
