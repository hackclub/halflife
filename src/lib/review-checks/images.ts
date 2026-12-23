import "server-only"
import sharp from "sharp"
import { readBoundedBody } from "@/lib/bounded-body"
import { type ContentBlock, jpegBlock } from "@/lib/review-checks/claude"
import { publicUrlFor } from "@/lib/uploads/r2"

const MAX_BYTES = 25 * 1024 * 1024
const EDGE = 1024

/** One of our uploads as Claude sees it, scaled down, or null when it can't be read as a picture. */
export async function uploadedImage(key: string): Promise<ContentBlock | null> {
	const url = publicUrlFor(key)
	if (!url) return null
	try {
		const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) })
		if (!res.ok) return null
		const read = await readBoundedBody(res, MAX_BYTES)
		if (read.reason !== undefined) return null
		return jpegBlock(
			await sharp(read.body)
				.rotate()
				.resize({ fit: "inside", height: EDGE, width: EDGE, withoutEnlargement: true })
				.flatten({ background: "#ffffff" })
				.jpeg({ quality: 80 })
				.toBuffer(),
		)
	} catch {
		return null
	}
}
