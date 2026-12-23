import "server-only"
import { HttpError } from "@/lib/errors"
import { pendingKey } from "@/lib/uploads/folders"
import {
	copyObject,
	deleteObject,
	hashObject,
	isVideoBytes,
	MAX_UPLOAD_BYTES,
	MissingUploadError,
	objectExists,
	readObjectHead,
	statObject,
	validateUpload,
} from "@/lib/uploads/r2"
import { sniffImage } from "@/lib/uploads/sniff"

export type StoredUploadKind = "image" | "video"

export interface VerifiedStoredUpload {
	contentType: string
	/** The bytes these checks were made on, for a copy that must take no others. */
	etag: string
	ext: string
	/** The SHA-256 of the bytes, for a picture named after its content; null for a video. */
	sha256: string | null
	size: number
	storedType: string | null
}

const DISCARDED = "That upload did not pass the checks, so it was discarded. Try again."

/**
 * Check an object the browser PUT straight into the bucket.
 *
 * Nothing about a direct upload is known until it has landed, so the checks the old route ran before `putObject` now run after it: the real size from the bucket rather than the client's claim, the bytes themselves, and for pictures the content hash the key is named after. That last one is what keeps a picture idempotent – the journal counts its evidence by URL, so if two uploads of the same screenshot got different keys they would count as two pictures.
 *
 * The stored Content-Type is checked here too, because a presigned PUT does not enforce the type it was signed with: R2 accepts any header the caller sends (measured against a live bucket). Without this a `.mp4` could be stored as `text/html` and served that way from the public asset host.
 *
 * Every read names the ETag of the first look, so all the checks are of the same bytes even if the uploader writes again while they run.
 */
async function verifyStoredUpload(
	key: string,
	kind: StoredUploadKind,
	expectedType: string,
	maxBytes = MAX_UPLOAD_BYTES,
): Promise<VerifiedStoredUpload> {
	const stat = await statObject(key)
	if (stat.size === 0 || stat.size > maxBytes)
		throw new HttpError("VALIDATION_FAILED", stat.size === 0 ? DISCARDED : `Files must be under ${maxBytes} bytes`)

	if (stat.type !== expectedType)
		throw new HttpError("VALIDATION_FAILED", "That upload arrived with the wrong content type. Try it again.")

	const ext = key.split(".").pop()?.toLowerCase() ?? ""

	if (kind === "video") {
		// A range, not the whole reel: the container signature and its brand list sit in the first few hundred bytes, and a WebM track list within the first megabyte.
		const head = await readObjectHead(key, 2 * 1024 * 1024, stat.etag)
		if (!isVideoBytes(head)) throw new HttpError("VALIDATION_FAILED", "That file does not look like a video")

		return { contentType: expectedType, etag: stat.etag, ext, sha256: null, size: stat.size, storedType: stat.type }
	}

	const { head, sha256 } = await hashObject(key, stat.etag)
	const sniffed = sniffImage(head)
	if (!sniffed) throw new HttpError("VALIDATION_FAILED", "That file does not look like a PNG, JPEG, GIF or WebP image")

	// The key for a picture is `<folder>/<userId>/<sha256>.<ext>`. If the name and the bytes disagree, the client did not mint this key from the picture it sent, and letting it through would break the one-picture-one-URL rule above. The extension has to agree with the bytes as well, so a `.png` name cannot hide a JPEG.
	const expected = key.split("/").pop()?.split(".")[0] ?? ""
	const extensionAgrees = validateUpload(`x.${ext}`, sniffed.contentType, stat.size).ok
	if (expected !== sha256 || !extensionAgrees) throw new HttpError("VALIDATION_FAILED", DISCARDED)

	return {
		contentType: sniffed.contentType,
		etag: stat.etag,
		ext: sniffed.ext,
		sha256,
		size: stat.size,
		storedType: stat.type,
	}
}

/**
 * Check what the browser sent for a key, and put it at that key.
 *
 * The upload waits under `pending/`, where its URL can still write. The checks run there, then exactly the bytes they passed are copied to the real key, which no client ever holds a URL for. A pending object that fails is deleted: the bucket is not a place to keep things the app refused.
 *
 * Safe to ask again: once the key holds a file, that file is what is checked and returned, and nothing sent later replaces it. That covers a confirm whose answer was lost, two at once, and a picture that was already stored.
 */
export async function publishStoredUpload(
	key: string,
	kind: StoredUploadKind,
	expectedType: string,
	maxBytes = MAX_UPLOAD_BYTES,
): Promise<VerifiedStoredUpload> {
	const pending = pendingKey(key)
	if (!(await objectExists(key)))
		try {
			const verified = await verifyStoredUpload(pending, kind, expectedType, maxBytes)
			await copyObject(pending, key, verified.etag)
			await discard(pending)
			return verified
		} catch (err) {
			// Gone part-way through means another confirm for the same key got there first, and its copy is below.
			if (!(err instanceof MissingUploadError)) {
				if (err instanceof HttpError && err.code === "VALIDATION_FAILED") await discard(pending)
				throw err
			}
		}

	const verified = await verifyStoredUpload(key, kind, expectedType, maxBytes)
	await discard(pending)
	return verified
}

/** Best-effort: a deletion that fails must not replace the answer the upload already has. The sweep takes what is left. */
async function discard(key: string): Promise<void> {
	await deleteObject(key).catch(err => console.error("[uploads] could not discard a pending upload:", key, err))
}
