import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import type { JournalReference } from "@/lib/journal-recovery"
import db from "@/lib/prisma8"
import { reviewImageKeys } from "@/lib/review-platform/missing-images"
import { containsPattern } from "@/lib/text"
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
