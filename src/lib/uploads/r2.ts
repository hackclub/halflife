/// <reference types="bun-types/s3" />
import "server-only"
import { createHash, createHmac, randomUUID } from "node:crypto"
import type { S3Client as BunS3Client } from "bun"
import { sleep } from "@/lib/concurrency"
import { HttpError, messageOf } from "@/lib/errors"
import { isRecord } from "@/lib/unknown"
import { pendingKey } from "@/lib/uploads/folders"

export { isUploadFolder, UPLOAD_FOLDERS, type UploadFolder } from "@/lib/uploads/folders"

const DEFAULT_MAX_UPLOAD_BYTES = 104_857_600

/**
 * An unparseable UPLOAD_MAX_BYTES used to yield NaN, and every `size > NaN` comparison is false – which silently removed the cap instead of failing loudly. Fall back to the default rather than trusting the environment.
 */
function parseMaxBytes(raw: string | undefined): number {
	if (raw === undefined) return DEFAULT_MAX_UPLOAD_BYTES
	const parsed = Number(raw)
	return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_UPLOAD_BYTES
}

export const MAX_UPLOAD_BYTES = parseMaxBytes(process.env.UPLOAD_MAX_BYTES)

const EXTENSION_MIME: { [_: string]: string[] } = {
	gif: ["image/gif"],
	jpeg: ["image/jpeg"],
	jpg: ["image/jpeg"],
	mov: ["video/quicktime"],
	mp4: ["video/mp4"],
	png: ["image/png"],
	webm: ["video/webm"],
	webp: ["image/webp"],
}

/**
 * ISO base media (MP4/MOV) brands that are video.
 *
 * `ftyp` alone is not enough: the same box opens HEIC, AVIF and JPEG 2000 images, so a still image renamed `.mp4` with a `video/mp4` content type would otherwise pass. Only brands a video actually uses are accepted, and a file whose major brand is unusual still passes if a compatible brand is known.
 */
const VIDEO_FTYP_BRANDS = new Set([
	"isom",
	"iso2",
	"iso3",
	"iso4",
	"iso5",
	"iso6",
	"iso8",
	"iso9",
	"mp41",
	"mp42",
	"avc1",
	"avc3",
	"hvc1",
	"hev1",
	"dash",
	"mmp4",
	"M4V ",
	"M4VH",
	"M4VP",
	"qt  ",
	"3gp4",
	"3gp5",
	"3gp6",
	"3g2a",
	"3g2b",
	"F4V ",
	"F4P ",
])

/** Four ASCII bytes at `offset`, or fewer/`\0` when the buffer is short. */
function brandAt(bytes: Uint8Array, offset: number): string {
	let brand = ""
	for (let i = 0; i < 4; i += 1) brand += String.fromCodePoint(bytes[offset + i] ?? 0)
	return brand
}

function isIsoBmffVideo(bytes: Uint8Array): boolean {
	if (brandAt(bytes, 4) !== "ftyp") return false
	if (VIDEO_FTYP_BRANDS.has(brandAt(bytes, 8))) return true

	// The major brand can be generic (`isom`) with the real one listed among the compatible brands, so scan those too. The box size is big-endian; a size of 0 means "to end of file" and is treated as the whole buffer.
	const declared = ((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0)
	const end = declared >= 16 ? Math.min(declared >>> 0, bytes.length) : bytes.length
	for (let offset = 16; offset + 4 <= end; offset += 4) if (VIDEO_FTYP_BRANDS.has(brandAt(bytes, offset))) return true
	return false
}

/**
 * Matroska/WebM codec ids are ASCII inside the Tracks element. A pure-audio WebM (Opus only) carries `A_*` ids and no video track, so the EBML magic alone is not enough; scan the head of the file for a video codec id.
 */
const WEBM_VIDEO_CODEC = /V_(VP8|VP9|AV1|MPEG4|MPEG2|THEORA|H264|H265|PRORES)/

function hasWebmVideoTrack(bytes: Uint8Array): boolean {
	const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1 << 20)).toString("latin1")
	return WEBM_VIDEO_CODEC.test(head)
}

/**
 * A MIME type and filename are only claims. These are the container signatures for the video formats the app accepts, so a renamed image or text file cannot become a reel by lying about its extension.
 */
export function isVideoBytes(bytes: Uint8Array): boolean {
	if (bytes.length < 12) return false

	// ISO base media (MP4/MOV): `....ftyp` at byte 4, then a brand that must be a video one – `heic`, `avif` and `jxl ` share the box and are not video.
	if (brandAt(bytes, 4) === "ftyp") return isIsoBmffVideo(bytes)

	// Matroska/WebM: EBML header 1A 45 DF A3, plus a video codec id.
	return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 && hasWebmVideoTrack(bytes)
}

/** The MIME type an extension maps to. Uploads validate that the extension and type agree, so the extension decides the type for an object already in the bucket. */
export function contentTypeForKey(key: string): string | null {
	const dot = key.lastIndexOf(".")
	if (dot === -1) return null
	const ext = key.slice(dot + 1).toLowerCase()
	return EXTENSION_MIME[ext]?.[0] ?? null
}

export interface UploadedObjectSummary {
	key: string
	lastModified: Date | null
	size: number
	storageClass: string | null
	url: string | null
}

export interface UploadedObjectPage {
	nextCursor: string | null
	objects: UploadedObjectSummary[]
	prefix: string
}

export function isUploadConfigured(): boolean {
	return Boolean(
		process.env.S3_ACCESS_KEY_ID
			&& process.env.S3_SECRET_ACCESS_KEY
			&& process.env.S3_BUCKET_NAME
			&& process.env.S3_ENDPOINT,
	)
}

function credentials() {
	return {
		accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
		secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
	}
}

/**
 * The S3 endpoint, without a bucket segment.
 *
 * Some configurations put the bucket in the endpoint path, like `/my-bucket`. Bun appends the bucket to a path-style endpoint, so leaving it there addresses the bucket twice; strip that one segment here and pass the bucket separately, as every other deployment already does.
 */
function endpoint(): string | undefined {
	const raw = process.env.S3_ENDPOINT
	const bucket = process.env.S3_BUCKET_NAME
	if (!raw || !bucket) return raw
	try {
		const url = new URL(raw)
		if (url.pathname.replaceAll(/^\/+|\/+$/g, "") !== bucket) return raw
		url.pathname = url.pathname.replace(/\/[^/]+\/?$/, "")
		return url.toString().replace(/\/$/, "")
	} catch {
		// Not a URL; the client will report that as a configuration error when it runs.
		return raw
	}
}

let cachedClient: BunS3Client | undefined

/**
 * The Bun S3 client, made on first use.
 *
 * Loaded at call time rather than at module load so a runtime without Bun still serves every page that only mints public URLs; the pages that read or write objects are the ones that need it. Production runs on Bun, which is where this exists.
 */
async function client(): Promise<BunS3Client> {
	if (cachedClient) return cachedClient
	const bun = await import("bun").catch(err => {
		console.error("[uploads] the Bun S3 client could not be loaded:", err)
		throw new HttpError("NOT_CONFIGURED", "File uploads need the Bun runtime on this deployment.")
	})
	cachedClient = new bun.S3Client({
		...credentials(),
		bucket: process.env.S3_BUCKET_NAME,
		endpoint: endpoint(),
		region: "auto",
	})
	return cachedClient
}

export async function listUploadedObjects(
	opts: { prefix?: string; cursor?: string; limit?: number } = {},
): Promise<UploadedObjectPage> {
	if (!isUploadConfigured()) throw new HttpError("NOT_CONFIGURED", "File uploads are not configured on this deployment")

	const prefix = opts.prefix ?? ""
	try {
		const s3 = await client()
		const result = await withBucketRetry(() =>
			s3.list({
				continuationToken: opts.cursor || undefined,
				maxKeys: Math.min(Math.max(opts.limit ?? 100, 1), 1000),
				prefix: prefix || undefined,
			}),
		)

		return {
			nextCursor: result.isTruncated ? (result.nextContinuationToken ?? null) : null,
			objects: (result.contents ?? []).flatMap(object => {
				if (!object.key) return []
				return [
					{
						key: object.key,
						lastModified: object.lastModified ? new Date(object.lastModified) : null,
						size: object.size ?? 0,
						storageClass: object.storageClass ?? null,
						url: publicUrlFor(object.key),
					},
				]
			}),
			prefix,
		}
	} catch (err) {
		throw asUploadError(err)
	}
}

/** Both extension and MIME type must be on the allowlist and must agree. */
export function validateUpload(
	filename: string,
	contentType: string,
	size: number,
): { ok: true; ext: string } | { ok: false; reason: string } {
	if (size > MAX_UPLOAD_BYTES) return { ok: false, reason: `File is larger than ${MAX_UPLOAD_BYTES} bytes` }

	const ext = filename.split(".").pop()?.toLowerCase() ?? ""
	const allowed = EXTENSION_MIME[ext]
	if (!allowed) return { ok: false, reason: `Unsupported file type: .${ext}` }
	if (!allowed.includes(contentType)) return { ok: false, reason: `Content type ${contentType} does not match .${ext}` }

	return { ext, ok: true }
}

/**
 * The SHA-256 of a file's bytes, as hex.
 *
 * Pictures are named after this rather than a random id, so the same screenshot picked twice – in one sitting, or later from another device – is one object and one URL. The journal counts its evidence by URL, so a random name per upload let one picture count as many.
 */
export function contentHash(body: Buffer): string {
	return createHash("sha256").update(body).digest("hex")
}

/**
 * Keys are namespaced by user. Stasis's flat `folder/timestamp-random.ext` makes abuse untraceable and orphan cleanup impossible.
 *
 * `name` is the object's name inside the user's folder. It defaults to a random UUID; images pass their content hash instead (see `contentHash`), so re-uploading one picture lands on the key it already has rather than on a second copy.
 */
export function buildObjectKey(userId: string, folder: string, ext: string, name: string = randomUUID()): string {
	return `${folder}/${userId}/${name}.${ext}`
}

/**
 * Does this key belong to this user?
 *
 * Every key this app mints is `<folder>/<userId>/<uuid>.<ext>`, so the owner is the second segment. Anything else came from somewhere else.
 *
 * This has to be checked wherever a client hands a key back, because keys are not secrets: the feed returns a full `videoUrl` for every reel, so any participant can read another participant's key and offer it as their own. Without this, someone could attach a stranger's timelapse to their journal as evidence for hours they did not work – which is the one thing the timelapse rule exists to make hard.
 *
 * `..` is refused separately, and so is `%`. Neither can appear in a minted key, and a key containing either is trying to be a path rather than a name: the browser resolves `covers/me/../../sessions/other/x` before it fetches, and the URL parser treats a `%2e%2e` segment as a double-dot too – so a check for a literal `..` alone would let both escape the user's own prefix.
 */
export function isOwnedKey(userId: string, key: string): boolean {
	if (key.includes("..") || key.includes("%")) return false
	return key.split("/")[1] === userId
}

export async function putObject(key: string, body: Buffer, contentType: string): Promise<void> {
	try {
		const s3 = await client()
		await withBucketRetry(() => s3.write(key, body, { type: contentType }))
	} catch (err) {
		throw asUploadError(err)
	}
}

/**
 * How long a presigned upload URL is good for.
 *
 * Long enough for a phone to find its file and start sending, short enough that a URL copied out of a devtools panel is not a standing invitation to write into someone's folder. The bytes do not have to arrive within the window once the PUT has started.
 */
export const PRESIGN_TTL_SECONDS = 300

export interface PresignedUpload {
	expiresAt: Date
	objectKey: string
	uploadUrl: string
}

/**
 * A URL that lets the browser PUT one object straight into the bucket.
 *
 * Every upload used to travel through this app first, and Cloudflare gives an origin about 100 seconds to answer. A reel is 14 MiB at the median here, which is already past that budget on a school uplink – so the edge returns 524 while the origin is still reading the body. A signed URL moves the transfer to R2, where no such timer exists, and leaves the origin free to serve pages.
 *
 * The URL writes to `pending/<key>`, never to the key itself: it stays good for minutes after the upload is confirmed, and a client that could still write to the final key could swap the file once it had been checked. `/confirm` copies the checked bytes across (`publishStoredUpload`).
 *
 * The key is minted by the caller from the session's own user id, so a URL can only ever write inside that user's prefix. What the URL cannot do is bound the size or pin the type: R2 accepts any Content-Type on a presigned PUT (measured - the signed value is not enforced), so `/confirm` checks the stored type and the real size afterwards and deletes anything that fails.
 */
export async function presignUpload(key: string, contentType: string): Promise<PresignedUpload> {
	if (!isUploadConfigured()) throw new HttpError("NOT_CONFIGURED", "File uploads are not configured on this deployment")
	try {
		const s3 = await client()
		const uploadUrl = s3.presign(pendingKey(key), {
			expiresIn: PRESIGN_TTL_SECONDS,
			method: "PUT",
			type: contentType,
		})
		return { expiresAt: new Date(Date.now() + PRESIGN_TTL_SECONDS * 1000), objectKey: key, uploadUrl }
	} catch (err) {
		throw asUploadError(err)
	}
}

export interface StoredObjectStat {
	/** Names these exact bytes, quotes included, for a later read or copy that must not see any others. */
	etag: string
	size: number
	type: string | null
}

/** No object at the key: the browser thought it had sent something, or the URL expired first. */
export class MissingUploadError extends HttpError {
	constructor() {
		super("VALIDATION_FAILED", "That upload did not arrive. Try sending it again.")
		this.name = "MissingUploadError"
	}
}

function isMissingObject(err: unknown): boolean {
	// A missing bucket is a 404 as well, and is the deployment's fault rather than the upload's.
	if (!isRecord(err) || err.code === "NoSuchBucket") return false
	return err.code === "NoSuchKey" || err.code === "NotFound" || (err.status ?? err.statusCode) === 404
}

/**
 * What actually landed in the bucket.
 *
 * Deliberately the bucket's answer rather than the client's: with a direct upload the size and type are claims until this asks. A missing object is a user-facing failure – the browser thought it had sent something, or the URL expired first – not a deployment fault.
 */
export async function statObject(key: string): Promise<StoredObjectStat> {
	try {
		const s3 = await client()
		const stat = await withBucketRetry(() => s3.stat(key))
		return { etag: stat.etag, size: stat.size, type: stat.type || null }
	} catch (err) {
		if (isMissingObject(err)) throw new MissingUploadError()
		throw asUploadError(err)
	}
}

/** Whether an object is already stored. A missing object is an answer, not an error; a bucket fault still throws. */
export async function objectExists(key: string): Promise<boolean> {
	try {
		await statObject(key)
		return true
	} catch (err) {
		if (err instanceof MissingUploadError) return false
		throw err
	}
}

/** A refusal from the bucket's HTTP API, in the shape Bun's own S3 errors have, so the retry and the wording treat both alike. */
async function s3Refusal(res: Response): Promise<Error> {
	const detail = (await res.text()).slice(0, 500)
	const code = /<Code>(\w+)<\/Code>/.exec(detail)?.[1]
	return Object.assign(new Error(`${res.status} ${res.statusText}: ${detail}`), {
		code,
		name: "S3Error",
		status: res.status,
	})
}

const CHANGED = "That upload changed while it was being checked. Send it again."

/** Read an object only if it still holds the bytes `etag` names. Bun's own reads take no conditions, so this goes through a signed URL. */
async function readUnchanged<T>(
	key: string,
	etag: string,
	read: (res: Response) => Promise<T>,
	range?: string,
): Promise<T> {
	try {
		const s3 = await client()
		return await withBucketRetry(async () => {
			const res = await fetch(s3.presign(key, { expiresIn: 60, method: "GET" }), {
				headers: { "if-match": etag, ...(range ? { range } : {}) },
				signal: AbortSignal.timeout(BUCKET_TIMEOUT_MS),
			})
			if (res.status === 412) throw new HttpError("CONFLICT", CHANGED)
			if (!res.ok) throw await s3Refusal(res)
			return read(res)
		})
	} catch (err) {
		if (isMissingObject(err)) throw new MissingUploadError()
		throw asUploadError(err)
	}
}

/** The first `bytes` of an object, fetched with a Range request so a video's header does not cost a whole reel. */
export function readObjectHead(key: string, bytes: number, etag: string): Promise<Buffer> {
	return readUnchanged(key, etag, async res => Buffer.from(await res.arrayBuffer()), `bytes=0-${bytes - 1}`)
}

/**
 * Every byte of an object, hashed as it arrives.
 *
 * Pictures are named after their hash (see `contentHash`), which is what makes re-picking one idempotent and stops a single picture counting twice in the journal. A direct upload cannot hash the bytes before they are stored, so the client sends the hash it named the key with and this checks it against the bytes that actually landed. The first chunk comes back too, for the format sniff.
 */
export function hashObject(key: string, etag: string): Promise<{ head: Buffer; sha256: string }> {
	return readUnchanged(key, etag, async res => {
		const hash = createHash("sha256")
		let head = Buffer.alloc(0)
		for await (const value of res.body ?? []) {
			const chunk = Buffer.from(value)
			hash.update(chunk)
			if (head.length < 4096) head = Buffer.concat([head, chunk.subarray(0, 4096 - head.length)])
		}
		return { head, sha256: hash.digest("hex") }
	})
}

/**
 * The bucket's own answers that mean "the fault is mine, ask again".
 *
 * R2's `InternalError` is one of these, and its message already gives the advice – "We encountered an internal error. Please try again." – because the same request a moment later usually succeeds. `SlowDown`, `ServiceUnavailable` and `RequestTimeout` are the same story told at a different moment.
 *
 * Only an `S3Error` qualifies. A network failure reaches the route as some other error and keeps its own retry semantics, because a connection that never opened says nothing about the bucket's health.
 */
const TRANSIENT_S3_CODES = new Set(["InternalError", "RequestTimeout", "ServiceUnavailable", "SlowDown"])

/** Long enough for the bucket to move past a bad moment, short enough not to hold the request open while it does. */
const BUCKET_RETRY_DELAY_MS = 250

/** The longest one read or copy may take, body included. */
const BUCKET_TIMEOUT_MS = 60_000

/** A bucket fault the caller can do nothing about except try the same request again. */
export function isTransientS3Error(err: unknown): boolean {
	if (!isRecord(err) || err.name !== "S3Error") return false
	if (typeof err.code === "string" && TRANSIENT_S3_CODES.has(err.code)) return true
	const status = typeof err.status === "number" ? err.status : err.statusCode
	return typeof status === "number" && status >= 500
}

/**
 * Run a bucket call, and once more if the bucket blamed itself.
 *
 * Everything this wraps is idempotent – a write to a fixed key, a read, a delete, a listing page – so a second attempt cannot create a second object or skip a page. One retry rather than a loop: the point is to ride out a single bad moment, not to hold the request open against a bucket that is down.
 *
 * A recovered moment is not logged. If the retry fails too, `asUploadError` says so in one line.
 */
async function withBucketRetry<T>(op: () => Promise<T>): Promise<T> {
	try {
		return await op()
	} catch (err) {
		if (!isTransientS3Error(err)) throw err
		await sleep(BUCKET_RETRY_DELAY_MS)
		return op()
	}
}

/**
 * Turn the bucket's refusals into answers the app can give.
 *
 * Credentials it rejected are an operator problem, not a user one. Without this they surface as an unhandled exception and the participant is told "Something went wrong" – which happened, with a Cloudflare API token pasted into `S3_ACCESS_KEY_ID`, and the phone only found out AFTER the video had been recorded and uploaded. A 503 saying uploads are misconfigured is both true and actionable; the detail stays in the server log, because the message the bucket returns names the credential.
 *
 * A bucket that is simply having a bad moment is an operator problem too, but a temporary one: by the time this runs it has already been retried once, so the participant gets a 503 that says to send it again instead of a stack trace and "Something went wrong". The log line is the bucket's own message and code, with no trace, because no frame in it would tell an operator anything they could act on.
 *
 * Anything left – a missing object, a network blip – keeps its own error and its retry semantics.
 */
function asUploadError(err: unknown): unknown {
	const details = isRecord(err) ? err : null
	const name = typeof details?.name === "string" ? details.name : undefined
	const code = typeof details?.code === "string" ? details.code : undefined
	// Bun's own refusals are configuration too: a bad endpoint, a missing credential or a signature it could not build.
	const bunConfigFault = code?.startsWith("ERR_S3_") === true
	const credentialFault =
		name === "S3Error"
		&& ["InvalidArgument", "InvalidAccessKeyId", "SignatureDoesNotMatch", "AccessDenied", "NoSuchBucket"].includes(
			code ?? "",
		)
	if (bunConfigFault || credentialFault) {
		console.error("[uploads] the bucket rejected our credentials:", err)
		return new HttpError(
			"NOT_CONFIGURED",
			"File uploads are misconfigured on this deployment. Nothing you did caused this.",
		)
	}
	if (isTransientS3Error(err)) {
		console.warn(`[uploads] the bucket is still failing (${code ?? "S3Error"}): ${messageOf(err)}`)
		return new HttpError(
			"UNAVAILABLE",
			"The file store had a problem on its side. Nothing you did caused this – send it again in a moment.",
		)
	}
	return err
}

/**
 * Remove an object.
 *
 * Deleting a post row does not delete its bytes – a soft-deleted reel can be restored by a moderator, and its video has to still be there when it is. So this is for the orphan sweep and for the smoke test, not for the delete path.
 */
export async function deleteObject(key: string): Promise<void> {
	try {
		const s3 = await client()
		await withBucketRetry(() => s3.delete(key))
	} catch (err) {
		throw asUploadError(err)
	}
}

const EMPTY_SHA256 = createHash("sha256").update("").digest("hex")

/** Percent-encode one ASCII character that `encodeURIComponent` leaves alone. */
function percentEncode(char: string): string {
	const code = char.codePointAt(0)
	if (code === undefined) return char
	return `%${code.toString(16).toUpperCase()}`
}

/** RFC 3986 encoding, per path segment, which is what SigV4 canonicalises. */
function encodeKey(key: string): string {
	return key
		.split("/")
		.map(segment => encodeURIComponent(segment).replaceAll(/[!'()*]/g, percentEncode))
		.join("/")
}

/**
 * Copy an object inside the bucket without moving its bytes through this process.
 *
 * Used to publish a checked upload under its real key, and to put a legacy `<bucket>/<key>` twin back at its root key after the upload sweep deleted the root object. The copy is server-side, so a multi-megabyte file is one small PUT.
 *
 * With `ifMatch`, only the bytes that ETag names are copied; anything else at the source by then is refused.
 */
export async function copyObject(sourceKey: string, destinationKey: string, ifMatch?: string): Promise<void> {
	if (!isUploadConfigured()) throw new HttpError("NOT_CONFIGURED", "File uploads are not configured on this deployment")
	const rawEndpoint = endpoint()
	const bucket = process.env.S3_BUCKET_NAME ?? ""
	const accessKeyId = process.env.S3_ACCESS_KEY_ID ?? ""
	const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY ?? ""
	if (!rawEndpoint || !bucket || !accessKeyId || !secretAccessKey)
		throw new HttpError("NOT_CONFIGURED", "File uploads are misconfigured")
	const base = rawEndpoint.replace(/\/$/, "")
	const { host } = new URL(base)
	const destinationPath = `/${bucket}/${encodeKey(destinationKey)}`
	const copySource = `/${bucket}/${encodeKey(sourceKey)}`
	const now = new Date()
	const amzDate = now.toISOString().replaceAll(/[:-]|\.\d{3}/g, "")
	const dateStamp = amzDate.slice(0, 8)
	// In name order, which is the order SigV4 signs them in.
	const headers: [string, string][] = [
		["x-amz-content-sha256", EMPTY_SHA256],
		["x-amz-copy-source", copySource],
		...(ifMatch ? [["x-amz-copy-source-if-match", ifMatch] satisfies [string, string]] : []),
		["x-amz-date", amzDate],
	]
	const signed = [["host", host], ...headers]
	const canonicalHeaders = signed.map(([name, value]) => `${name}:${value}\n`).join("")
	const signedHeaders = signed.map(([name]) => name).join(";")
	const canonicalRequest = `PUT\n${destinationPath}\n\n${canonicalHeaders}\n${signedHeaders}\n${EMPTY_SHA256}`
	const scope = `${dateStamp}/auto/s3/aws4_request`
	const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${createHash("sha256").update(canonicalRequest).digest("hex")}`
	const dateKey = createHmac("sha256", `AWS4${secretAccessKey}`).update(dateStamp).digest()
	const regionKey = createHmac("sha256", dateKey).update("auto").digest()
	const serviceKey = createHmac("sha256", regionKey).update("s3").digest()
	const signingKey = createHmac("sha256", serviceKey).update("aws4_request").digest()
	const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex")
	const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

	for (let attempt = 1; ; attempt += 1) {
		const refusal = await sendCopy(`${base}${destinationPath}`, [["authorization", authorization], ...headers])
		if (!refusal) return
		if (refusal.status === 412) throw new HttpError("CONFLICT", CHANGED)
		if (isMissingObject(refusal)) throw new MissingUploadError()
		const final = refusal.status !== undefined && refusal.status < 500 && refusal.status !== 429
		if (final || attempt === 3) throw asUploadError(refusal)
		await sleep(250 * 2 ** (attempt - 1))
	}
}

/** One copy request: null once it is done, or what went wrong. A copy that fails part-way is a 200 with an error for a body, so the status alone does not say it worked. */
async function sendCopy(url: string, headers: [string, string][]): Promise<(Error & { status?: number }) | null> {
	try {
		const res = await fetch(url, { headers, method: "PUT", signal: AbortSignal.timeout(BUCKET_TIMEOUT_MS) })
		if (!res.ok) return await s3Refusal(res)
		const answer = await res.text()
		if (!answer.includes("<Error>")) return null
		return Object.assign(new Error(answer.slice(0, 500)), { name: "S3Error", status: 500 })
	} catch (err) {
		return err instanceof Error ? err : new Error(String(err))
	}
}

/**
 * Mint a public URL from a stored key. Keys are stored rather than URLs so the bucket or CDN can move without rewriting every row.
 */
export function publicUrlFor(key: string | null | undefined): string | null {
	if (!key) return null
	// Rows imported from a sibling programme carry their old asset host rather than a key of ours, and there is nothing to mint; pass an absolute URL through untouched. A key this app minted never starts with a scheme.
	if (/^https?:\/\//i.test(key)) return key
	const base = process.env.S3_PUBLIC_URL
	if (!base) return null
	return `${base.replace(/\/$/, "")}/${key}`
}
