export type BoundedBody = { body: ArrayBuffer; reason?: never } | { body?: never; reason: "too-large" | "unreadable" }

/**
 * Read a streamed body into memory without letting the sender decide how much memory that spends.
 *
 * Content-Length is checked first (cheap, and what a normal sender provides), then the stream is counted as it is read, so a chunked body cannot skip the check by omitting the header. A declared-too-large body is cancelled rather than left dangling on its connection. This is the one capped reader: the request parsers, the forge client, the retrying fetcher and the review repo reads all answer "too large" and "unreadable" through here so the cap means the same thing everywhere.
 */
export async function readBoundedBody(
	source: { body: ReadableStream<Uint8Array> | null; headers: Headers },
	maxBytes: number,
): Promise<BoundedBody> {
	const declared = Number(source.headers.get("content-length") ?? "")
	if (Number.isFinite(declared) && declared > maxBytes) {
		await source.body?.cancel().catch(() => undefined)
		return { reason: "too-large" }
	}
	if (!source.body) return { body: new ArrayBuffer(0) }

	const reader = source.body.getReader()
	const chunks: Uint8Array[] = []
	let total = 0
	try {
		while (true) {
			const { done, value } = await reader.read()
			if (done) break
			total += value.byteLength
			if (total > maxBytes) {
				await reader.cancel().catch(() => undefined)
				return { reason: "too-large" }
			}
			chunks.push(value)
		}
	} catch {
		return { reason: "unreadable" }
	}
	return { body: new Uint8Array(Buffer.concat(chunks)).buffer }
}
