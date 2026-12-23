import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { MAX_LIVE_CLAIMS_PER_REVIEWER } from "@/lib/config/review-goal"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

export type ClaimResult =
	| { ok: true; expiresAt: Date }
	| { capped: true; ok: false }
	| { ok: false; heldBy: string; heldByName: string | null; expiresAt: Date }

/**
 * Take an exclusive lock on a submission.
 *
 * `submissionId` is unique, so this is a single insert that either succeeds or collides. Never implement claiming as read-then-write: two reviewers opening the queue at the same moment both read "unclaimed" and both proceed.
 */
export async function claimSubmission(submissionId: string, reviewerId: string): Promise<ClaimResult> {
	const owner = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("themeProject", project => project.select("userId"))
		.first()
	if (!owner?.themeProject) throw new HttpError("NOT_FOUND", "Submission not found")
	if (owner.themeProject.userId === reviewerId)
		throw new HttpError("FORBIDDEN", "You cannot review your own submission")

	const settings = await getProgramSettings()
	const expiresAt = new Date(Date.now() + settings.reviewClaimTtlMinutes * 60_000)
	const expiresAtText = formatDbTimestamp(expiresAt)
	const nowText = formatDbTimestamp(new Date())

	// Opportunistically clear a dead reviewer's lock so a queue isn't blocked for up to a full sweep interval.
	await db.orm.public.ReviewClaim.where({ submissionId })
		.where(claim => or(claim.expiresAt.lt(nowText), claim.reviewerId.eq(reviewerId)))
		.deleteAndCount()

	// One reviewer may hold only so many ships at once, so nobody can lock up the queue by claiming widely and deciding slowly.
	// Counted after the delete above, so reclaiming a ship already held never counts against its holder.
	const live = await db.orm.public.ReviewClaim.where({ reviewerId })
		.where(claim => claim.expiresAt.gt(nowText))
		.aggregate(a => ({ count: a.count() }))
	if (live.count >= MAX_LIVE_CLAIMS_PER_REVIEWER) return { capped: true, ok: false }

	try {
		await db.orm.public.ReviewClaim.create({ expiresAt: expiresAtText, reviewerId, submissionId })
		return { expiresAt, ok: true }
	} catch (err) {
		// Only the unique violation means someone else holds it. Anything else is a real failure, and reporting it as a held claim would send the reviewer to a name that is not there.
		if (!isUniqueViolation(err)) throw err
		const held = await db.orm.public.ReviewClaim.where({ submissionId })
			.include("reviewer", reviewer => reviewer.select("displayName", "name"))
			.first()
		if (!held?.reviewer) throw new HttpError("CONFLICT", "Could not claim this submission")
		return {
			expiresAt: parseDbTimestamp(held.expiresAt),
			heldBy: held.reviewerId,
			// The claim conflict is shown on the queue, so it names them the way the queue does.
			heldByName: displayName(held.reviewer),
			ok: false,
		}
	}
}

export async function releaseClaim(submissionId: string, reviewerId: string): Promise<void> {
	const claim = await db.orm.public.ReviewClaim.where({ submissionId }).select("reviewerId").first()
	if (!claim) return
	if (claim.reviewerId !== reviewerId) throw new HttpError("FORBIDDEN", "That claim belongs to another reviewer")
	// By holder as well: the claim can expire and be taken by someone else after the read above.
	await db.orm.public.ReviewClaim.where({ reviewerId, submissionId }).deleteAndCount()
}

export function sweepExpiredClaims(): Promise<number> {
	return db.orm.public.ReviewClaim.where(claim => claim.expiresAt.lt(formatDbTimestamp(new Date()))).deleteAndCount()
}
