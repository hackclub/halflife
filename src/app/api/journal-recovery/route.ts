import { fail, ok, parseUploadForm, rateLimitedInMemory } from "@/lib/api"
import { requestInfo } from "@/lib/audit"
import { HttpError, messageOf } from "@/lib/errors"
import { withWriteSession } from "@/lib/guards"
import {
	classifyRecoveredEntry,
	extractZipEntries,
	MAX_RECOVERY_ZIP_BYTES,
	planDestinations,
	type RecoveredImage,
	type RecoveryFileResult,
} from "@/lib/journal-recovery"
import {
	findJournalReferences,
	missingJournalImagesForUser,
	pictureIsMissing,
	recordRecoveryCredit,
} from "@/lib/journal-recovery-server"
import { recordConfirmedUpload } from "@/lib/uploads/confirmed"
import { isUploadConfigured, objectExists, putObject } from "@/lib/uploads/r2"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * Take back the zip a maker recovered from their browser cache, and bucket each picture where its journal already looks for it.
 *
 * The recovery tool (`scripts/find-missing-journal-images` (the Go tool)) hands a maker a zip of `<sha256>.<ext>` pictures plus a manifest. Each file is re-verified here – re-hashed against its name and sniffed as the image it claims to be – then resolved against the journals that reference that hash and written to those exact `sessions/<userId>/<hash>.<ext>` keys, with the confirmed-upload record every other journal image carries. A picture no journal references any more is still bucketed, into the uploader's own sessions folder. One bad file is reported in place and never loses the rest of the zip.
 */
export const POST = withWriteSession(async (req: Request, { gate }) => {
	if (rateLimitedInMemory(`journal-recovery:${gate.user.id}`, 5, 60_000))
		return fail("RATE_LIMITED", "Too many recoveries at once. Wait a minute and try again")

	if (!isUploadConfigured()) return fail("NOT_CONFIGURED", "File uploads are not configured on this deployment")

	const parsed = await parseUploadForm(req, MAX_RECOVERY_ZIP_BYTES)
	if (parsed.error) return parsed.error
	const file = parsed.data.get("file")
	if (!(file instanceof File)) return fail("INVALID_BODY", "Expected a `file` field")
	if (!/\.zip$/i.test(file.name))
		return fail("VALIDATION_FAILED", "That file is not a zip. Upload the zip the recovery tool made for you")

	let extracted: ReturnType<typeof extractZipEntries>
	try {
		extracted = extractZipEntries(new Uint8Array(await file.arrayBuffer()))
	} catch {
		return fail(
			"VALIDATION_FAILED",
			"That file is not a readable zip. Upload the zip exactly as the recovery tool made it",
		)
	}

	const results: RecoveryFileResult[] = extracted.skipped.map(skipped => ({
		destinations: [],
		hash: null,
		name: skipped.name,
		projects: [],
		reason: skipped.reason,
		status: "skipped",
	}))
	const manifestByHash = new Map<string, string[]>()
	const images: RecoveredImage[] = []
	const seenHashes = new Set<string>()
	for (const entry of extracted.entries) {
		const classified = classifyRecoveredEntry(entry.name, entry.data)
		if (classified.kind === "manifest") {
			for (const row of classified.manifest)
				manifestByHash.set(row.hash, [...(manifestByHash.get(row.hash) ?? []), ...row.projects])
			continue
		}
		if (classified.kind === "skip") {
			results.push({
				destinations: [],
				hash: null,
				name: classified.name,
				projects: [],
				reason: classified.reason,
				status: "skipped",
			})
			continue
		}
		if (seenHashes.has(classified.image.hash)) {
			results.push({
				destinations: [],
				hash: classified.image.hash,
				name: classified.image.name,
				projects: manifestByHash.get(classified.image.hash) ?? [],
				reason: "That picture appears twice in this zip",
				status: "skipped",
			})
			continue
		}
		seenHashes.add(classified.image.hash)
		images.push(classified.image)
	}

	const references = await findJournalReferences(images.map(image => image.hash))
	const bucketed: { hash: string; key: string }[] = []

	for (const image of images) {
		const destinations = planDestinations(image, references.get(image.hash) ?? [], gate.user.id)
		const projects = [
			...new Set([
				...(manifestByHash.get(image.hash) ?? []),
				...destinations.flatMap(destination => (destination.projectTitle ? [destination.projectTitle] : [])),
			]),
		]
		const done: string[] = []
		let failed: string | null = null
		let viaJournal = false
		let already = true
		// Asked before anything is written: only a picture the bucket did not hold anywhere earns towards coins.
		const wasMissing = await pictureIsMissing(
			image.hash,
			destinations.map(destination => destination.key),
		).catch(err => {
			console.error("[journal-recovery] could not check whether a picture was missing:", err)
			return false
		})
		for (const destination of destinations)
			try {
				const exists = await objectExists(destination.key)
				if (!exists) await putObject(destination.key, image.bytes, image.contentType)
				await recordConfirmedUpload({
					byteSize: image.bytes.length,
					contentHash: image.hash,
					contentType: image.contentType,
					folder: "sessions",
					objectKey: destination.key,
					userId: destination.ownerId,
				})
				done.push(destination.key)
				if (wasMissing) bucketed.push({ hash: image.hash, key: destination.key })
				if (exists) continue
				already = false
				if (destination.via === "journal") viaJournal = true
			} catch (err) {
				console.error("[journal-recovery] could not bucket", destination.key, err)
				failed =
					err instanceof HttpError && err.code === "NOT_CONFIGURED"
						? "File saving is not available on this server right now. Nothing you did caused this"
						: messageOf(err) || "The file store had a problem saving that picture"
			}
		const status = done.length === 0 ? "failed" : already ? "already" : viaJournal ? "restored" : "saved"
		results.push({ destinations: done, hash: image.hash, name: image.name, projects, reason: failed, status })
	}

	// Credit after bucketing: the pictures are saved either way, so a credit failure is logged and reported as no coins rather than failing a recovery that landed.
	let bonusCoinAwarded = false
	let coinsAwarded = 0
	let bannerGranted = false
	if (bucketed.length > 0)
		try {
			const {
				bannerGranted: granted,
				bonusCoinAwarded: bonus,
				coinsAwarded: awarded,
			} = await recordRecoveryCredit(gate.user.id, gate.user.email, bucketed, await requestInfo())
			bonusCoinAwarded = bonus
			coinsAwarded = awarded
			bannerGranted = granted
		} catch (err) {
			console.error("[journal-recovery] could not credit the recovery:", err)
		}

	const missing = await missingJournalImagesForUser(gate.user.id).catch(() => null)
	return ok({
		bannerGranted,
		bonusCoinAwarded,
		coinsAwarded,
		files: results,
		stillMissingForYou: missing?.count ?? null,
	})
})
