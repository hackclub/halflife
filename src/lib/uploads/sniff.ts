/**
 * What an image's bytes claim to be, from their first few – or null if they are not a PNG, JPEG, GIF or WebP.
 *
 * A filename and a Content-Type are only claims, so every path that stores a picture (a direct upload, a
 * re-hosted one, a recovered journal image) asks the bytes themselves. Kept apart from `remote` so those
 * callers can sniff without dragging the fetcher's DNS answers into the module, and so it can be tested alone.
 */
export function sniffImage(bytes: Buffer): { contentType: string; ext: string } | null {
	if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
		return { contentType: "image/png", ext: "png" }

	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
		return { contentType: "image/jpeg", ext: "jpg" }

	if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("latin1")))
		return { contentType: "image/gif", ext: "gif" }

	if (
		bytes.length >= 12
		&& bytes.subarray(0, 4).toString("latin1") === "RIFF"
		&& bytes.subarray(8, 12).toString("latin1") === "WEBP"
	)
		return { contentType: "image/webp", ext: "webp" }

	return null
}
