import db, { isUniqueViolation } from "../src/lib/prisma8"
import { PENDING_PREFIX } from "../src/lib/uploads/folders"
import {
	contentTypeForKey,
	copyObject,
	isUploadConfigured,
	listUploadedObjects,
	type UploadedObjectSummary,
} from "../src/lib/uploads/r2"
import {
	contentHashFromName,
	keyFromStoredReference,
	keysInMarkdown,
	parseObjectKey,
} from "../src/lib/uploads/referenced"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Record an `uploaded_object` row for every bucket object some row already references.
 *
 * The confirmation record was added on 2026-11-18, and the migration that created its table backfilled nothing. The hourly upload sweep treats a missing row as an abandoned upload and deletes it, so without this every pre-existing cover, reel, journal picture, submission attachment, demo video, shop image and timelapse object is deleted once it is past the sweep's day grace. Rows are only created for objects that are still in the bucket and have a known owner and extension; keys whose object is already gone are counted and reported rather than invented.
 *
 * A referenced root key whose object was already deleted can still be recovered when its pre-migration `<bucket>/<key>` twin or another bucket key with the same content hash is still there: the script copies that object back to the root key before recording it.
 *
 * Read-only unless `--commit` is passed. Safe to run again: a key that already has a row is skipped.
 *
 * Run `bun run uploads:backfill-objects` (dry run), then `bun run uploads:backfill-objects -- --commit` to write.
 */

const commit = process.argv.includes("--commit")
const CREATE_BATCH_SIZE = 500

interface PlannedUpload {
	byteSize: number
	contentHash: string | null
	contentType: string
	folder: string
	objectKey: string
	userId: string
}

interface RestorableUpload extends PlannedUpload {
	source: string
}

function publicOrigin(): string | null {
	const base = process.env.S3_PUBLIC_URL?.replace(/\/+$/, "")
	if (!base) {
		console.error("Set S3_PUBLIC_URL first")
		return null
	}
	return base
}

async function main(): Promise<void> {
	const origin = publicOrigin()
	if (!origin) {
		process.exitCode = 1
		return
	}
	const originUrl = origin
	if (!isUploadConfigured()) {
		console.error(
			"Uploads are not configured: set S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET_NAME and S3_ENDPOINT",
		)
		process.exitCode = 1
		return
	}
	const bucketName = process.env.S3_BUCKET_NAME ?? ""

	const references = new Map<string, string>()
	const sourceCounts = new Map<string, number>()

	function addKey(key: string | null, source: string): void {
		if (!key) return
		if (!references.has(key)) references.set(key, source)
		sourceCounts.set(source, (sourceCounts.get(source) ?? 0) + 1)
	}

	function addStored(raw: string | null | undefined, source: string): void {
		addKey(keyFromStoredReference(raw, originUrl), source)
	}

	console.log("reading upload references…")
	const [projects, posts, sessions, media, submissions, shopItems, timelapses, users] = await Promise.all([
		db.orm.public.ThemeProject.select("coverImageKey").all(),
		db.orm.public.Post.select("objectKey", "thumbnailKey").all(),
		db.orm.public.WorkSession.select("content").all(),
		db.orm.public.SessionMedia.select("objectKey").all(),
		db.orm.public.PhaseSubmission.select("attachmentKeys", "demoVideoKey").all(),
		db.orm.public.ShopItem.select("imageUrl").all(),
		db.orm.public.SessionTimelapse.select("playbackUrl", "thumbnailUrl").all(),
		db.orm.public.User.select("id", "image").all(),
	])

	for (const project of projects) addStored(project.coverImageKey, "project cover")
	for (const post of posts) {
		addStored(post.objectKey, "reel")
		addStored(post.thumbnailKey, "reel thumbnail")
	}
	for (const session of sessions)
		for (const key of keysInMarkdown(session.content ?? "", origin)) addKey(key, "journal image")
	for (const item of media) addStored(item.objectKey, "journal media")
	for (const submission of submissions) {
		for (const key of submission.attachmentKeys ?? []) addStored(key, "submission attachment")
		addStored(submission.demoVideoKey, "demo video")
	}
	for (const item of shopItems) addStored(item.imageUrl, "shop image")
	for (const timelapse of timelapses) {
		addStored(timelapse.playbackUrl, "timelapse playback")
		addStored(timelapse.thumbnailUrl, "timelapse thumbnail")
	}
	for (const user of users) addStored(user.image, "user image")

	const userIds = new Set(users.map(user => user.id))
	console.log(`${references.size} referenced keys`)
	for (const [source, count] of sourceCounts) console.log(`  ${source}: ${count}`)

	console.log("listing the bucket…")
	const bucket = new Map<string, UploadedObjectSummary>()
	let cursor: string | null = null
	do {
		const page = await listUploadedObjects({ cursor: cursor ?? undefined, limit: 1000 })
		// A pending upload was never checked, so it can neither be a reference nor stand in for a missing one.
		for (const object of page.objects) if (!object.key.startsWith(PENDING_PREFIX)) bucket.set(object.key, object)
		cursor = page.nextCursor
	} while (cursor)
	console.log(`${bucket.size} objects in the bucket`)

	const byContentHash = new Map<string, UploadedObjectSummary[]>()
	for (const object of bucket.values()) {
		const name = object.key.slice(object.key.lastIndexOf("/") + 1)
		const hash = contentHashFromName(name)
		if (!hash) continue
		const list = byContentHash.get(hash) ?? []
		list.push(object)
		byContentHash.set(hash, list)
	}

	const recorded = new Set((await db.orm.public.UploadedObject.select("objectKey").all()).map(row => row.objectKey))

	const plan: PlannedUpload[] = []
	const restorable: RestorableUpload[] = []
	const missingFromBucket: string[] = []
	const invalidKeys: string[] = []
	const unknownOwners: string[] = []
	const unknownTypes: string[] = []
	let alreadyRecorded = 0

	for (const [key, source] of references) {
		if (recorded.has(key)) {
			alreadyRecorded += 1
			continue
		}
		const parts = parseObjectKey(key)
		if (!parts) {
			invalidKeys.push(key)
			continue
		}
		let stored = bucket.get(key)
		let copySource: string | null = null
		if (!stored) {
			const legacyKey = `${bucketName}/${key}`
			const legacy = bucket.get(legacyKey)
			if (legacy) {
				stored = legacy
				copySource = legacyKey
			}
		}
		if (!stored) {
			const hash = contentHashFromName(parts.name)
			const copy = (hash === null ? [] : (byContentHash.get(hash) ?? [])).find(
				object => object.key !== key && !object.key.startsWith(`${bucketName}/`),
			)
			if (copy) {
				stored = copy
				copySource = copy.key
			}
		}
		if (!stored) {
			missingFromBucket.push(`${key} (${source})`)
			continue
		}
		if (!userIds.has(parts.userId)) {
			unknownOwners.push(key)
			continue
		}
		const contentType = contentTypeForKey(key)
		if (!contentType) {
			unknownTypes.push(key)
			continue
		}
		const row: PlannedUpload = {
			byteSize: stored.size,
			contentHash: contentHashFromName(parts.name),
			contentType,
			folder: parts.folder,
			objectKey: key,
			userId: parts.userId,
		}
		if (copySource === null) plan.push(row)
		else restorable.push({ ...row, source: copySource })
	}

	const byFolder = new Map<string, number>()
	for (const row of [...plan, ...restorable]) byFolder.set(row.folder, (byFolder.get(row.folder) ?? 0) + 1)

	console.log(
		`${alreadyRecorded} already recorded, ${plan.length} to backfill, ${restorable.length} recoverable from bucket copies, ${missingFromBucket.length} referenced but missing from the bucket`,
	)
	for (const [folder, count] of byFolder) console.log(`  ${folder}: ${count}`)
	if (restorable.length > 0) {
		console.log("will restore these from their source copies:")
		for (const row of restorable.slice(0, 5)) console.log(`  ${row.source}\n    → ${row.objectKey}`)
		if (restorable.length > 5) console.log(`  and ${restorable.length - 5} more`)
	}
	const skipped: [string, string[]][] = [
		["referenced but missing from the bucket", missingFromBucket],
		["not in the app's key shape", invalidKeys],
		["owner is not a user", unknownOwners],
		["unknown file type", unknownTypes],
	]
	for (const [label, keys] of skipped) {
		if (keys.length === 0) continue
		console.warn(`${keys.length} skipped: ${label}`)
		for (const key of keys.slice(0, 5)) console.warn(`  ${key}`)
		if (keys.length > 5) console.warn(`  and ${keys.length - 5} more`)
	}

	if (plan.length === 0 && restorable.length === 0) return
	if (!commit) {
		console.log("\ndry run; pass --commit to write")
		return
	}

	if (restorable.length > 0) {
		let restored = 0
		let nextRestore = 0
		const restoreOne = async (): Promise<void> => {
			while (nextRestore < restorable.length) {
				const index = nextRestore
				nextRestore += 1
				const row = restorable[index]
				if (!row) continue
				try {
					await copyObject(row.source, row.objectKey)
					plan.push({
						byteSize: row.byteSize,
						contentHash: row.contentHash,
						contentType: row.contentType,
						folder: row.folder,
						objectKey: row.objectKey,
						userId: row.userId,
					})
					restored += 1
				} catch (err) {
					console.error(
						`failed to restore ${row.objectKey} from ${row.source}:`,
						err instanceof Error ? err.message : err,
					)
					process.exitCode = 1
				}
			}
		}
		await Promise.all(Array.from({ length: Math.min(8, restorable.length) }, () => restoreOne()))
		console.log(`restored ${restored}/${restorable.length} objects from bucket copies`)
	}

	let written = 0
	for (let start = 0; start < plan.length; start += CREATE_BATCH_SIZE) {
		const batch = plan.slice(start, start + CREATE_BATCH_SIZE)
		try {
			await db.orm.public.UploadedObject.createAll(batch)
			written += batch.length
		} catch {
			// A confirm racing this backfill could insert one of these keys first; retry one by one and let the unique index decide.
			for (const row of batch)
				try {
					await db.orm.public.UploadedObject.create(row)
					written += 1
				} catch (rowErr) {
					if (!isUniqueViolation(rowErr)) throw rowErr
				}
		}
	}
	console.log(`recorded ${written} uploads in uploaded_object`)
}

await runBackfill(main)
