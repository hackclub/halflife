import "server-only"
import { displayName } from "@/lib/display-name"
import { ReviewPass, Role } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getSlackUserNames } from "@/lib/site/slack"
import { parseDbTimestamp } from "@/lib/time"

export interface ReviewerTally {
	id: string
	name: string
	/** When TRUSTED was granted, which is when they were signed off. Null if they have not been. */
	signedOffAt: Date | null
	/** Reviews since `signedOffAt`; zero when not signed off. */
	sinceSignOff: number
	total: number
}

/**
 * Every reviewer who is not an admin, with how many reviews they have made in all and since they were signed off.
 *
 * A review is a FINAL review in their name that an admin has not voided. One invalidated by a reopen still counts: the reviewer did the work.
 */
export async function listReviewerTallies(): Promise<ReviewerTally[]> {
	const roles = await db.orm.public.UserRole.where(role => role.role.in([Role.ADMIN, Role.REVIEWER, Role.TRUSTED]))
		.select("grantedAt", "role", "userId")
		.all()
	// Admins are staff, not reviewers working towards a sign-off.
	const admins = new Set(roles.filter(role => role.role === Role.ADMIN).map(role => role.userId))
	const ids = [...new Set(roles.filter(role => role.role !== Role.ADMIN).map(role => role.userId))].filter(
		id => !admins.has(id),
	)
	if (ids.length === 0) return []

	const [users, reviews] = await Promise.all([
		db.orm.public.User.where(user => user.id.in(ids))
			.select("displayName", "id", "name", "slackId")
			.all(),
		db.orm.public.SubmissionReview.where({ pass: ReviewPass.FINAL })
			.where(review => review.reviewerId.in(ids))
			.where(review => review.voidedAt.isNull())
			.select("createdAt", "reviewerId")
			.all(),
	])

	// Reviewers go by their Slack names in #half-life-review, so the panel uses them too; a failed lookup comes back as a `<@id>` mention and falls back to the account's name.
	const slackNames = await getSlackUserNames(users.flatMap(user => (user.slackId ? [user.slackId] : [])))
	const nameOf = (user: (typeof users)[number]) => {
		const slackName = user.slackId ? slackNames.get(user.slackId) : undefined
		return slackName && !slackName.startsWith("<@") ? slackName : displayName(user, "Reviewer")
	}
	const signedOff = new Map(roles.filter(role => role.role === Role.TRUSTED).map(role => [role.userId, role.grantedAt]))
	const tallies = new Map(
		users.map(user => {
			const at = signedOff.get(user.id) ?? null
			return [
				user.id,
				{
					id: user.id,
					name: nameOf(user),
					signedOffAt: at ? parseDbTimestamp(at) : null,
					sinceAt: at,
					sinceSignOff: 0,
					total: 0,
				},
			]
		}),
	)
	for (const review of reviews) {
		const tally = review.reviewerId ? tallies.get(review.reviewerId) : undefined
		if (!tally) continue
		tally.total++
		// Both are the database's `YYYY-MM-DD HH:MM:SS.sss`, so they compare as strings.
		if (tally.sinceAt !== null && review.createdAt >= tally.sinceAt) tally.sinceSignOff++
	}

	return [...tallies.values()]
		.map(({ id, name, signedOffAt, sinceSignOff, total }) => ({ id, name, signedOffAt, sinceSignOff, total }))
		.toSorted(
			(a, b) =>
				Number(b.signedOffAt !== null) - Number(a.signedOffAt !== null)
				|| b.sinceSignOff - a.sinceSignOff
				|| b.total - a.total
				|| a.name.localeCompare(b.name),
		)
}
