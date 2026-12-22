import { createHash } from "node:crypto"
import { Unzip, UnzipInflate } from "fflate"
import { isRecord } from "@/lib/unknown"
import { parseObjectKey } from "@/lib/uploads/referenced"
import { sniffImage } from "@/lib/uploads/sniff"

/**
 * Recovery of journal images lost in the December 2026 upload sweep, from the zip `scripts/find-missing-journal-images` (the Go tool) leaves on a maker's machine.
 *
 * The script names each recovered picture after its bytes – `<sha256>.<ext>` – plus a `matches.json` manifest, because the bucket key a journal picture lives at is `sessions/<userId>/<sha256>.<ext>`: putting the bytes back at that key is the whole repair, and no journal entry has to be rewritten. This module is the part that can be decided from the zip alone (what is in it, whether each file is honestly the image its name claims, and where a verified image belongs); looking up which journal entries point at a hash, and writing to the bucket, live server-side beside the route that uses them.
 */

/** The most a recovery zip may be, compressed. A maker's handful of recovered pictures is nowhere near it; the cap is what stops a zip deciding how much memory the server spends. */
export const MAX_RECOVERY_ZIP_BYTES = 100 * 1024 * 1024

/** The most entries one zip may carry into memory. */
export const MAX_RECOVERY_ENTRIES = 500

/** The most one recovered picture may be uncompressed – the same bound a re-hosted journal image gets. */
export const MAX_RECOVERED_IMAGE_BYTES = 25 * 1024 * 1024

/** The most uncompressed bytes one zip may expand to, all entries together. */
export const MAX_RECOVERED_TOTAL_BYTES = 150 * 1024 * 1024

/** Distinct pictures a maker saves back for one coin, counted over everything they have ever saved back – see `coinsAwardedForRecovery`. */
export const RECOVERY_IMAGES_PER_COIN = 10

/** The award banner a maker's profile gains for saving journal pictures back, and where it links. */
export const RECOVERY_BANNER_TEXT = "Helped save Half Life"
export const RECOVERY_BANNER_LINK = "/save-journal-images"

/**
 * Coins a recovery earns, from the distinct pictures the maker had already saved back and the fresh distinct ones this zip adds.
 *
 * Credited on the cumulative count, never per zip: nine pictures earn nothing yet, the tenth earns the coin whenever it arrives, and the same picture handed back twice counts once. A maker who drips one picture at a time and a maker who sends one zip of a hundred land on exactly the same coins for the same pictures.
 */
export function coinsAwardedForRecovery(previousDistinct: number, freshDistinct: number): number {
	return (
		Math.floor((previousDistinct + freshDistinct) / RECOVERY_IMAGES_PER_COIN)
		- Math.floor(previousDistinct / RECOVERY_IMAGES_PER_COIN)
	)
}

/**
 * Whether this recovery earns the one-off bonus coin for saving back more than one picture.
 *
 * Credited once, at the moment a maker's cumulative distinct count crosses from one or fewer to more than one: a first zip of five earns it at once, a first picture alone does not, and the second distinct picture whenever it arrives does. Re-uploading pictures already credited moves nothing, so the bonus cannot be farmed by dripping the same files back.
 */
export function recoveryBonusAwarded(previousDistinct: number, freshDistinct: number): boolean {
	return previousDistinct <= 1 && previousDistinct + freshDistinct > 1
}

const HASHED_IMAGE_NAME = /^([0-9a-f]{64})\.([a-z0-9]+)$/i

/** The SHA-256 and extension a recovered file's name claims, or null when it is not named the way the recovery script names its matches. */
export function hashFromEntryName(name: string): { ext: string; hash: string } | null {
	const base = name.split(/[\\/]/).at(-1) ?? ""
	const match = HASHED_IMAGE_NAME.exec(base)
	if (!match?.[1]) return null
	return { ext: (match[2] ?? "").toLowerCase(), hash: match[1].toLowerCase() }
}

/** A picture handed back by the recovery script, verified against its own name. */
export interface RecoveredImage {
	bytes: Buffer
	contentType: string
	ext: string
	hash: string
	name: string
}

/** One row of the script's `matches.json`, as much of it as a person recognises. */
export interface RecoveryManifestEntry {
	hash: string
	projects: string[]
}

/** What one zip entry turned out to be. Anything that is not a verified picture is told why, in place, rather than failing the whole zip. */
export type RecoveredClassification =
	| { image: RecoveredImage; kind: "image" }
	| { kind: "manifest"; manifest: RecoveryManifestEntry[]; name: string }
	| { kind: "skip"; name: string; reason: string }

/** The SHA-256 of a file's bytes, as hex – the identity a recovered picture is named and bucketed by. */
export function sha256Hex(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex")
}

function parseManifest(bytes: Buffer): RecoveryManifestEntry[] {
	let parsed: unknown
	try {
		parsed = JSON.parse(bytes.toString("utf8"))
	} catch {
		return []
	}
	if (!Array.isArray(parsed)) return []
	return parsed.flatMap(entry => {
		if (!isRecord(entry) || typeof entry.hash !== "string") return []
		const hash = entry.hash.toLowerCase()
		if (!/^[0-9a-f]{64}$/.test(hash)) return []
		const projects = Array.isArray(entry.projects)
			? entry.projects.filter((project): project is string => typeof project === "string")
			: []
		return [{ hash, projects }]
	})
}

/**
 * Decide one zip entry.
 *
 * The name is only a claim, so the bytes are re-hashed and must land on the name they arrived under, and sniffed as the image the extension says they are. A picture that fails either check is skipped with the reason named, because a recovered zip is handled by a teenager on a school laptop, not by whoever wrote it: one dishonest or damaged file must not lose the rest.
 */
export function classifyRecoveredEntry(name: string, bytes: Buffer): RecoveredClassification {
	const base = name.split(/[\\/]/).at(-1) ?? ""
	if (name.endsWith("/") || name.endsWith("\\"))
		return { kind: "skip", name, reason: "That entry is a folder, not a recovered image" }
	if (base.toLowerCase() === "matches.json") return { kind: "manifest", manifest: parseManifest(bytes), name }
	const named = hashFromEntryName(name)
	if (!named)
		return { kind: "skip", name, reason: "That file is not named like a recovered journal image (<hash>.<ext>)" }
	if (bytes.length === 0) return { kind: "skip", name, reason: "That file is empty" }
	if (bytes.length > MAX_RECOVERED_IMAGE_BYTES)
		return { kind: "skip", name, reason: `That image is over ${MAX_RECOVERED_IMAGE_BYTES} bytes` }

	const hash = sha256Hex(bytes)
	if (hash !== named.hash)
		return {
			kind: "skip",
			name,
			reason: "That file's bytes do not match the hash in its filename, so it is not the image it claims to be",
		}

	const sniffed = sniffImage(bytes)
	if (!sniffed) return { kind: "skip", name, reason: "That file does not look like a PNG, JPEG, GIF or WebP image" }

	const namedExt = named.ext === "jpeg" ? "jpg" : named.ext
	if (namedExt !== sniffed.ext)
		return {
			kind: "skip",
			name,
			reason: `That file is named .${named.ext} but its bytes are a ${sniffed.ext.toUpperCase()}`,
		}

	return {
		image: { bytes, contentType: sniffed.contentType, ext: sniffed.ext, hash, name },
		kind: "image",
	}
}

const PUSH_BYTES = 16 * 1024

/** One file lifted out of a recovery zip, not yet decided. */
export interface ZipEntry {
	data: Buffer
	name: string
}

/** A zip entry refused before it was ever inflated, with the reason its handler can show. */
export interface SkippedZipEntry {
	name: string
	reason: string
}

/**
 * Lift every entry out of a zip, refusing the ones the caps refuse before a byte of them is inflated.
 *
 * The central-directory sizes are the admission check: an entry whose declared uncompressed size breaks a cap is never started, so a small zip cannot expand into a large memory bill. Where a zip was written streaming and declares no size, the running total is checked as its chunks land and the entry is terminated when it crosses the cap. Throws when the bytes are not a readable zip at all.
 */
export function extractZipEntries(zip: Uint8Array): { entries: ZipEntry[]; skipped: SkippedZipEntry[] } {
	const entries: ZipEntry[] = []
	const skipped: SkippedZipEntry[] = []
	// Declared sizes are admitted up front; a streaming zip declares none, so its landed bytes are counted as they arrive instead.
	let declaredTotal = 0
	let landedTotal = 0
	let seenEntries = 0

	const unzip = new Unzip(file => {
		seenEntries += 1
		const { name, originalSize } = file
		if (name.endsWith("/") || name.endsWith("\\")) return
		if (seenEntries > MAX_RECOVERY_ENTRIES) {
			skipped.push({ name, reason: `That zip has more than ${MAX_RECOVERY_ENTRIES} files` })
			return
		}
		if (originalSize !== undefined && originalSize > MAX_RECOVERED_IMAGE_BYTES) {
			skipped.push({ name, reason: `That image is over ${MAX_RECOVERED_IMAGE_BYTES} bytes` })
			return
		}
		if (originalSize !== undefined && declaredTotal + originalSize > MAX_RECOVERED_TOTAL_BYTES) {
			skipped.push({ name, reason: "That zip expands past the size limit for one recovery" })
			return
		}
		if (originalSize !== undefined) declaredTotal += originalSize

		const chunks: Buffer[] = []
		let landed = 0
		let refused = false
		file.ondata = (err, data, final) => {
			if (err) {
				if (!refused) skipped.push({ name, reason: "That file could not be read out of the zip" })
				refused = true
				return
			}
			if (refused) return
			landed += data.length
			// Declared sizes can lie, so what actually inflates is counted too.
			landedTotal += data.length
			if (landed > MAX_RECOVERED_IMAGE_BYTES || landedTotal > MAX_RECOVERED_TOTAL_BYTES) {
				skipped.push({ name, reason: "That file expands past the size limit for one recovery" })
				refused = true
				file.terminate()
				return
			}
			chunks.push(Buffer.from(data))
			if (!final) return
			entries.push({ data: Buffer.concat(chunks), name })
		}
		file.start()
	})
	unzip.register(UnzipInflate)

	try {
		// Fed in small pieces: fflate inflates each push in one allocation, so this is what lets the caps above stop a bomb partway.
		for (let at = 0; at < zip.length; at += PUSH_BYTES)
			unzip.push(zip.subarray(at, at + PUSH_BYTES), at + PUSH_BYTES >= zip.length)
	} catch {
		throw new Error("That file is not a readable zip")
	}
	if (seenEntries === 0) throw new Error("That file is not a readable zip")
	return { entries, skipped }
}

/** One bucket key a journal already points at with this picture's hash, and the project that entry belongs to. */
export interface JournalReference {
	key: string
	projectTitle: string | null
}

/** Where one verified picture belongs in the bucket, and whose it is there. */
export interface RecoveryDestination {
	key: string
	ownerId: string
	projectTitle: string | null
	via: "journal" | "uploads"
}

/**
 * The keys one recovered picture is restored to.
 *
 * Every journal that points at these bytes gets its own key back – the same picture uploaded by two makers is two keys with one hash – and where no journal points at it any more, the picture is still bucketed, into the uploader's own sessions folder as a confirmed upload they can attach from the repair prompt on the broken image. Nothing is ever written into a stranger's prefix on a stranger's say-so beyond the key the bytes themselves name.
 */
export function planDestinations(
	image: Pick<RecoveredImage, "ext" | "hash">,
	references: readonly JournalReference[],
	uploaderId: string,
): RecoveryDestination[] {
	const byKey = new Map<string, RecoveryDestination>()
	for (const reference of references) {
		const parts = parseObjectKey(reference.key)
		if (parts?.folder !== "sessions") continue
		const stem = parts.name.split(".")[0]?.toLowerCase() ?? ""
		if (stem !== image.hash) continue
		if (byKey.has(reference.key)) continue
		byKey.set(reference.key, {
			key: reference.key,
			ownerId: parts.userId,
			projectTitle: reference.projectTitle,
			via: "journal",
		})
	}
	if (byKey.size > 0) return [...byKey.values()]
	return [
		{
			key: `sessions/${uploaderId}/${image.hash}.${image.ext}`,
			ownerId: uploaderId,
			projectTitle: null,
			via: "uploads",
		},
	]
}

/** How one handed-back file ended up. */
export type RecoveryOutcome = "restored" | "saved" | "already" | "skipped" | "failed"

/** The outcome for one file in a recovery zip, as the page shows it. */
export interface RecoveryFileResult {
	destinations: string[]
	hash: string | null
	name: string
	projects: string[]
	reason: string | null
	status: RecoveryOutcome
}
