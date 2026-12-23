import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import type { DbOrTx } from "@/lib/prisma8"

/**
 * Whether anything other than a reel still points at one of a maker's stored files.
 *
 * Every write that takes a key checks it belongs to the caller, so only the owner's own rows can hold one. The columns are the ones `scripts/backfill-uploaded-objects.ts` lists as references; keep the two in step. Submissions and entries of a deleted project count, since they stay on record. Reels are the caller's to check, because it knows which one is going.
 */
export async function isObjectReferenced(client: DbOrTx, ownerId: string, key: string): Promise<boolean> {
	// Wildcards in a key are escaped so an underscore cannot match a different file.
	const mention = `%${key.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`
	const { public: tables } = client.orm

	const submissions = await tables.PhaseSubmission.where(row => row.themeProject.some(p => p.userId.eq(ownerId)))
		.select("attachmentKeys", "demoVideoKey")
		.all()
	if (submissions.some(row => row.demoVideoKey === key || row.attachmentKeys?.includes(key))) return true

	const found = await Promise.all([
		tables.ThemeProject.where({ coverImageKey: key, userId: ownerId }).select("id").first(),
		tables.WorkSession.where(row => row.themeProject.some(p => p.userId.eq(ownerId)))
			.where(row => row.content.ilike(mention))
			.select("id")
			.first(),
		tables.SessionMedia.where({ objectKey: key }).select("id").first(),
		tables.SessionTimelapse.where(row => row.workSession.some(s => s.themeProject.some(p => p.userId.eq(ownerId))))
			.where(row => or(row.playbackUrl.ilike(mention), row.thumbnailUrl.ilike(mention)))
			.select("id")
			.first(),
		tables.ShopItem.where(row => row.imageUrl.ilike(mention))
			.select("id")
			.first(),
		tables.User.where({ id: ownerId })
			.where(row => row.image.ilike(mention))
			.select("id")
			.first(),
	])
	return found.some(row => row !== null)
}
