import lostPictureHashes from "@/lib/journal-recovery-hashes.json" with { type: "json" }
import { lockKey } from "@/lib/locks"
import { objectExists } from "@/lib/uploads/r2"
import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { logAuditTx } from "@/lib/audit"
import { appendLedgerEntry, lockUserCredit } from "@/lib/currency"
import { AuditAction, LedgerKind } from "@/lib/enums"
import {
	coinsAwardedForRecovery,
	type JournalReference,
	RECOVERY_BANNER_LINK,
	RECOVERY_BANNER_TEXT,
	recoveryBonusAwarded,
} from "@/lib/journal-recovery"
import db, { type DbOrTx } from "@/lib/prisma8"
import { reviewImageKeys } from "@/lib/review-platform/missing-images"
import { containsPattern } from "@/lib/text"
import { isRecord } from "@/lib/unknown"
import { contentHashFromName, keysInMarkdown, parseObjectKey } from "@/lib/uploads/referenced"

/**
 * The database side of journal image recovery: which journal entries point at a recovered picture's hash, and how many of a maker's own pictures are still missing.
 *
 * A recovered picture's hash is its bucket identity, so the journals that point at it are found by the references they already carry – a `sessions/<userId>/<hash>.<ext>` key in a session's Markdown or its attached media. Nothing here trusts the zip's manifest for a destination: the manifest is a maker's-machine claim, and the database is the record of what the journals actually reference.
 */

/** The hash a sessions key is named after, or null when the key is not a content-addressed journal picture. */
function journalKeyHash(key: string): string | null {
	const parts = parseObjectKey(key)
	if (parts?.folder !== "sessions") return null
	return contentHashFromName(parts.name)
}

/**
 * Every journal reference to any of these hashes, keyed by hash.
 *
 * One query per table for the whole zip, each an `ilike` over the stored keys or Markdown for any of the hashes at once. A hash nobody references is simply absent from the map, and the caller buckets that picture into the uploader's own folder instead (see `planDestinations`).
 */
export async function findJournalReferences(hashes: readonly string[]): Promise<Map<string, JournalReference[]>> {
	const unique = [...new Set(hashes)]
	const references = new Map<string, JournalReference[]>()
	if (unique.length === 0) return references
	const origin = process.env.S3_PUBLIC_URL ?? ""
	const add = (hash: string, reference: JournalReference): void => {
		const existing = references.get(hash)
		if (existing) existing.push(reference)
		else references.set(hash, [reference])
	}

	const media = await db.orm.public.SessionMedia.where(row =>
		or(...unique.map(hash => row.objectKey.ilike(containsPattern(hash)))),
	)
		.select("objectKey", "workSessionId")
		.all()
	// Project titles are display only, for the result list; one extra read for the sessions the media belongs to.
	const mediaSessionIds = [...new Set(media.map(row => row.workSessionId))]
	const mediaTitles = new Map<string, string | null>()
	if (mediaSessionIds.length > 0) {
		const sessions = await db.orm.public.WorkSession.where(row => row.id.in(mediaSessionIds))
			.include("themeProject", project => project.select("title"))
			.all()
		for (const session of sessions) mediaTitles.set(session.id, session.themeProject?.title ?? null)
	}
	for (const row of media) {
		const hash = journalKeyHash(row.objectKey)
		if (hash && unique.includes(hash))
			add(hash, { key: row.objectKey, projectTitle: mediaTitles.get(row.workSessionId) ?? null })
	}

	const journalSessions = await db.orm.public.WorkSession.where(session =>
		and(
			session.deletedAt.isNull(),
			or(...unique.map(hash => session.content.ilike(containsPattern(hash)))),
			session.themeProject.some(project => project.deletedAt.isNull()),
		),
	)
		.select("content")
		.include("themeProject", project => project.select("title"))
		.all()
	for (const session of journalSessions)
		for (const key of keysInMarkdown(session.content ?? "", origin)) {
			const hash = journalKeyHash(key)
			if (hash && unique.includes(hash)) add(hash, { key, projectTitle: session.themeProject?.title ?? null })
		}
	return references
}

/** What is still missing from one maker's journals: how many pictures, on which projects. */
export interface MissingJournalImages {
	count: number
	projects: string[]
}

/**
 * The maker's own journal pictures that have no confirmed upload behind them – the same count the review queue shows staff, asked of the maker's own entries.
 *
 * "Missing" is the absence of an `UploadedObject` record, matching how reviewers are told about the incident: a key with bytes in the bucket but no record never got confirmed, and a key with a record is one the app checked.
 */
export async function missingJournalImagesForUser(userId: string): Promise<MissingJournalImages> {
	const sessions = await db.orm.public.WorkSession.where(session => and(session.deletedAt.isNull()))
		.where(session => session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.select("content")
		.include("media", media => media.select("objectKey"))
		.include("themeProject", project => project.select("title"))
		.all()
	if (sessions.length === 0) return { count: 0, projects: [] }

	const origin = process.env.S3_PUBLIC_URL ?? ""
	const keysByProject = new Map<string, Set<string>>()
	const allKeys = new Set<string>()
	for (const session of sessions) {
		const keys = reviewImageKeys(
			session.content,
			(session.media ?? []).map(media => media.objectKey),
			origin,
		)
		if (keys.length === 0) continue
		const title = session.themeProject?.title ?? null
		const projectKey = title ?? ""
		const owned = keysByProject.get(projectKey) ?? new Set<string>()
		for (const key of keys) {
			owned.add(key)
			allKeys.add(key)
		}
		keysByProject.set(projectKey, owned)
	}
	if (allKeys.size === 0) return { count: 0, projects: [] }

	const recorded = new Set(
		(
			await db.orm.public.UploadedObject.where(row => row.objectKey.in([...allKeys]))
				.select("objectKey")
				.all()
		).map(row => row.objectKey),
	)

	let count = 0
	const projects: string[] = []
	for (const [title, keys] of keysByProject) {
		const missing = [...keys].filter(key => !recorded.has(key)).length
		if (missing === 0) continue
		count += missing
		if (title) projects.push(title)
	}
	return { count, projects }
}

/** What one recovery earned the maker who sent the pictures back. */
export interface RecoveryCredit {
	bannerGranted: boolean
	bonusCoinAwarded: boolean
	coinsAwarded: number
}

const LOST_PICTURES: ReadonlySet<string> = new Set(lostPictureHashes)

/** Whether these are a lost picture that the bucket still holds nowhere: not at any key they are about to be written to, nor at any other key they were uploaded under. */
export async function pictureIsMissing(hash: string, destinationKeys: readonly string[]): Promise<boolean> {
	// Only pictures the sweep is known to have lost. Any other new file is also absent from the bucket, so absence alone would pay for random images.
	if (!LOST_PICTURES.has(hash)) return false
	const uploaded = await db.orm.public.UploadedObject.where({ contentHash: hash }).select("objectKey").all()
	for (const key of new Set([...destinationKeys, ...uploaded.map(row => row.objectKey)]))
		if (await objectExists(key)) return false
	return true
}

/** Every picture hash anyone has been credited with saving back, with who was credited, from the recovery audit rows. */
async function creditedRecoveryHashes(tx: DbOrTx): Promise<{ actorId: string | null; hash: string }[]> {
	const rows = await tx.orm.public.AuditLog.where({
		action: AuditAction.USER_UPDATE_SESSION,
		targetType: "UploadedObject",
	})
		.select("actorId", "metadata")
		.all()
	return rows.flatMap(({ actorId, metadata }) => {
		if (!isRecord(metadata) || !Array.isArray(metadata.recoveredJournalImages)) return []
		return metadata.recoveredJournalImages.flatMap(entry =>
			isRecord(entry) && typeof entry.hash === "string" && /^[0-9a-f]{64}$/.test(entry.hash)
				? [{ actorId, hash: entry.hash }]
				: [],
		)
	})
}

/**
 * Credit one recovery: mint its coins, grant the banner on a first save-back, and write the audit row the next recovery counts from – one transaction under the maker's credit lock.
 *
 * Coins are one per ten distinct pictures over everything the maker has ever saved back (see `coinsAwardedForRecovery`), plus one bonus coin the moment that cumulative count passes one picture (see `recoveryBonusAwarded`), so the audit rows are the registry: the hashes in them are the credited set, and this recovery's fresh hashes are the ones not yet in it. The banner lands only on a profile with no banner yet, so an award someone already holds is never overwritten by helping.
 */
export function recordRecoveryCredit(
	userId: string,
	actorEmail: string | null,
	bucketed: readonly { hash: string; key: string }[],
	request: { ip: string | null; userAgent: string | null },
): Promise<RecoveryCredit> {
	return db.transaction(async tx => {
		// One lock for every maker, so two cannot both be the first to save the same picture back.
		await lockKey(tx, "journal-recovery-credit")
		await lockUserCredit(tx, userId)
		const everyone = await creditedRecoveryHashes(tx)
		const taken = new Set(everyone.map(row => row.hash))
		const credited = new Set(everyone.filter(row => row.actorId === userId).map(row => row.hash))
		const creditable = bucketed.filter(entry => !taken.has(entry.hash))
		const fresh = new Set(creditable.map(entry => entry.hash))
		const bonusCoinAwarded = recoveryBonusAwarded(credited.size, fresh.size)
		const coinsAwarded = coinsAwardedForRecovery(credited.size, fresh.size) + (bonusCoinAwarded ? 1 : 0)

		if (coinsAwarded > 0)
			await appendLedgerEntry(tx, {
				amount: coinsAwarded,
				kind: LedgerKind.JOURNAL_RECOVERY,
				note: "Recovered journal images",
				userId,
			})

		let bannerGranted = false
		if (fresh.size > 0) {
			const me = await tx.orm.public.User.whereUnique({ id: userId }).select("profileBanner").first()
			if (me && !me.profileBanner?.trim()) {
				await tx.orm.public.User.where({ id: userId }).updateFirst({
					profileBanner: RECOVERY_BANNER_TEXT,
					profileBannerLink: RECOVERY_BANNER_LINK,
				})
				bannerGranted = true
			}
		}

		await logAuditTx(tx, {
			action: AuditAction.USER_UPDATE_SESSION,
			actorEmail,
			actorId: userId,
			ip: request.ip,
			metadata: { recoveredJournalImages: creditable.map(entry => ({ hash: entry.hash, key: entry.key })) },
			targetType: "UploadedObject",
			userAgent: request.userAgent,
		})
		return { bannerGranted, bonusCoinAwarded, coinsAwarded }
	})
}
