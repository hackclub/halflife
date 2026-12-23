import "server-only"
import db from "@/lib/prisma8"
import { DAY_MS } from "@/lib/time"
import { PENDING_PREFIX } from "@/lib/uploads/folders"
import { deleteObject, listUploadedObjects, UPLOAD_FOLDERS, type UploadedObjectSummary } from "@/lib/uploads/r2"

/**
 * The sweep for uploads that were never confirmed.
 *
 * A presigned PUT cannot bound what lands behind it (Bun's presign signs the key, method and claimed type; the
 * bucket accepts any size and type, and `/confirm` is the only check – which the uploader may simply never
 * call). Until now such an object lived at its public URL indefinitely: hostile content under this deployment's
 * branding, and unbounded storage at 30 presigns a minute. The confirmed-upload record is the line between
 * evidence and debris, so this hourly job deletes listed objects that have no record once they are a day old –
 * long past the 5-minute presign TTL and any plausible upload-then-confirm gap on a slow connection.
 *
 * Uploads now land under `pending/` and are copied out once checked, so most debris is there: files never confirmed, or sent again after they were. The upload folders are still swept for objects whose record was never written.
 *
 * Deletions per run are capped, so a listing gone wrong (a new prefix full of history, say) removes at most one
 * capped batch and reports the rest as deferred for the next run rather than emptying the bucket in one pass.
 */

/** How long an unconfirmed object may sit before it is debris: a day, against a 5-minute presign TTL. */
export const UNCONFIRMED_GRACE_MS = DAY_MS

/** The most one run deletes. The backlog drains a capped batch an hour; a runaway listing cannot purge the bucket. */
export const MAX_SWEEP_DELETIONS_PER_RUN = 200

export interface SweepResult {
	/** Eligible for deletion but over this run's cap; the next run takes them. */
	deferred: number
	/** Objects deleted, or that a dry run would delete. */
	deleted: number
	dryRun: boolean
	/** Every object examined across the upload folders. */
	examined: number
}

/** The keys past the grace with no confirmed-upload record. An unknown age (`lastModified` null) is never deleted on a guess. */
export function selectUnconfirmedForDeletion(
	objects: readonly UploadedObjectSummary[],
	confirmedKeys: ReadonlySet<string>,
	now: Date,
	graceMs: number = UNCONFIRMED_GRACE_MS,
): string[] {
	return objects.flatMap(object => {
		if (confirmedKeys.has(object.key) || !object.lastModified) return []
		return now.getTime() - object.lastModified.getTime() > graceMs ? [object.key] : []
	})
}

export async function sweepUnconfirmedUploads(options: { dryRun: boolean }): Promise<SweepResult> {
	const now = new Date()
	const result: SweepResult = { deferred: 0, deleted: 0, dryRun: options.dryRun, examined: 0 }
	let budget = MAX_SWEEP_DELETIONS_PER_RUN

	// Nothing under `pending/` is ever recorded, so all of it goes once it is past the grace.
	for (const prefix of [...UPLOAD_FOLDERS.map(folder => `${folder}/`), PENDING_PREFIX]) {
		let cursor: string | undefined
		do {
			const page = await listUploadedObjects({ cursor, limit: 1000, prefix })
			result.examined += page.objects.length

			const records =
				page.objects.length > 0
					? await db.orm.public.UploadedObject.where(row => row.objectKey.in(page.objects.map(object => object.key)))
							.select("objectKey")
							.all()
					: []
			const confirmed = new Set(records.map(record => record.objectKey))
			const eligible = selectUnconfirmedForDeletion(page.objects, confirmed, now)

			for (const key of eligible) {
				if (budget <= 0) {
					result.deferred += 1
					continue
				}
				budget -= 1
				result.deleted += 1
				if (!options.dryRun) await deleteObject(key)
			}

			cursor = page.nextCursor ?? undefined
		} while (cursor)
	}

	return result
}
