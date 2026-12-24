import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { avatarUrl } from "@/lib/avatar"
import { displayName } from "@/lib/display-name"
import { Phase, PhaseStatus, type Theme } from "@/lib/enums"
import { hasFundingIssued } from "@/lib/funding-state"
import { pageResult, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { containsPattern } from "@/lib/text"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

export interface ProjectFilters {
	buildStatus?: PhaseStatus
	designStatus?: PhaseStatus
	/** Only projects, or owners, with an extension still running. */
	extended?: boolean
	/** Matches the project's title, description or repo, or its owner's name. The owner's email and Slack ID are matched too, but only for a caller who may see PII. */
	q?: string
	theme?: Theme
	tier?: number
	/**
	 * Include rows nobody has started. Every theme's row is made at sign-up, so without this the list is five placeholders per participant.
	 */
	unstarted?: boolean
}

/** One row of the admin project directory, with its owner's directory fields. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns. */
export interface ProjectDirectoryRow {
	buildStatus: Models.public_ThemeProject["buildStatus"]
	/** Whether the maker declined parts funding on the newest design hand-in. Null until a design has been handed in. */
	designFundingDeclined: boolean | null
	designStatus: Models.public_ThemeProject["designStatus"]
	/** The disputes raised on this project's hand-ins, oldest hand-in first. Empty for most projects. */
	disputes: ProjectDirectoryDispute[]
	/** Whether the design's funding has already been issued, so its funding choice can no longer change. */
	fundingIssued: boolean
	githubRepo: string | null
	grantSent: boolean
	grantUsd: number | null
	id: string
	/** The newest hand-in, whose review page is what the project's link to the review platform opens. Null until the maker has handed a phase in. */
	latestSubmissionId: string | null
	requestedTier: number | null
	starterProjectId: string | null
	submissionExtensionUntil: Date | null
	theme: Models.public_ThemeProject["theme"]
	tier: number | null
	title: string
	updatedAt: Date
	user: {
		displayName: string | null
		email: string
		id: string
		image: string | null
		name: string | null
		slackId: string | null
		submissionExtensionUntil: Date | null
	}
	workSessions: {
		effectiveDate: string | null
		hoursApproved: number | null
		hoursClaimed: number
		id: string
		phase: Phase
		title: string
	}[]
}

/** One maker's dispute on a hand-in, with its thread, as the project list needs it. */
export interface ProjectDirectoryDispute {
	createdAt: Date
	id: string
	makerId: string | null
	makerImage: string | null
	makerName: string | null
	messages: {
		author: {
			displayName: string | null
			id: string
			image: string | null
			name: string | null
			slackId: string | null
		} | null
		body: string
		createdAt: Date
		fromReviewer: boolean
		id: string
	}[]
	note: string
	outcome: "upheld" | "stood" | "superseded" | "returned" | null
	phase: Phase
	resolvedAt: Date | null
	resolvedById: string | null
	resolvedByImage: string | null
	resolvedByName: string | null
	/** The hand-in the dispute is on, whose id the dispute page is addressed by. */
	submissionId: string
}

/** A hand-in with its dispute loaded, as the admin project reads select it. */
interface DisputeSubmissionRow {
	dispute: {
		createdAt: string
		id: string
		messages: {
			author: {
				displayName: string | null
				id: string
				image: string | null
				name: string | null
				slackId: string | null
			} | null
			body: string
			createdAt: string
			fromReviewer: boolean
			id: string
		}[]
		note: string
		outcome: ProjectDirectoryDispute["outcome"]
		resolvedAt: string | null
		resolvedById: string | null
	} | null
	id: string
	phase: Phase
}

/** The names and pictures of whoever closed the given disputes, fetched by the ids on their rows (the model has no resolver relation), so a thread can name its closer. */
export async function disputeResolverNames(
	submissions: DisputeSubmissionRow[],
): Promise<Map<string, { image: string | null; name: string }>> {
	const ids = [...new Set(submissions.flatMap(({ dispute }) => (dispute?.resolvedById ? [dispute.resolvedById] : [])))]
	if (ids.length === 0) return new Map()
	const users = await db.orm.public.User.where(user => user.id.in(ids))
		.select("displayName", "id", "image", "name", "slackId")
		.all()
	return new Map(users.map(user => [user.id, { image: avatarUrl(user), name: displayName(user, "A reviewer") }]))
}

/** A project's disputes, one per hand-in that has one, with the database's timestamp text parsed. */
export const projectDisputesOf = (
	submissions: DisputeSubmissionRow[],
	resolverNames: Map<string, { image: string | null; name: string }> = new Map<
		string,
		{ image: string | null; name: string }
	>(),
	maker?: { id: string; image: string | null; name: string | null },
): ProjectDirectoryDispute[] =>
	submissions.flatMap(({ dispute, id, phase }) => {
		if (!dispute) return []
		return [
			{
				createdAt: parseDbTimestamp(dispute.createdAt),
				id: dispute.id,
				makerId: maker?.id ?? null,
				makerImage: maker?.image ?? null,
				makerName: maker?.name ?? null,
				messages: dispute.messages.map(message => ({
					author: message.author,
					body: message.body,
					createdAt: parseDbTimestamp(message.createdAt),
					fromReviewer: message.fromReviewer,
					id: message.id,
				})),
				note: dispute.note,
				outcome: dispute.outcome,
				phase,
				resolvedAt: parseNullableTimestamp(dispute.resolvedAt),
				resolvedById: dispute.resolvedById,
				resolvedByImage: dispute.resolvedById ? (resolverNames.get(dispute.resolvedById)?.image ?? null) : null,
				resolvedByName: dispute.resolvedById ? (resolverNames.get(dispute.resolvedById)?.name ?? null) : null,
				submissionId: id,
			},
		]
	})

/**
 * Blank dispute authors' Slack IDs for a caller with no PII clearance.
 *
 * The thread still names its authors, but the contact identifier does not ride along in the payload: both redaction branches (the user detail and this list) blank the owner's email/Slack and must do the same for every message author, or a VIEW_USERS caller who may not see contact details gets them all anyway. Avatars are resolved from the ID server-side before this point, so nothing visual changes.
 */
export function redactDisputeAuthorSlackIds(disputes: ProjectDirectoryDispute[]): ProjectDirectoryDispute[] {
	return disputes.map(dispute => ({
		...dispute,
		messages: dispute.messages.map(message => ({
			...message,
			author: message.author ? { ...message.author, slackId: null } : null,
		})),
	}))
}

export async function listProjects(
	opts: ProjectFilters & { cursor?: string; limit: number },
	flags?: { includeDisputes?: boolean; includePii?: boolean },
): Promise<{ items: ProjectDirectoryRow[]; nextCursor: string | null }> {
	const includePii = flags?.includePii ?? false
	const now = new Date()
	const nowText = formatDbTimestamp(now)
	const q = opts.q?.trim()
	const { tier } = opts
	// Every filter ANDs, as the old AND array did: the cursor pages within the filtered list rather than cancelling a filter out.
	let filtered = db.orm.public.ThemeProject.where({ deletedAt: null }).orderBy([
		project => project.updatedAt.desc(),
		project => project.id.desc(),
	])
	if (!opts.unstarted) filtered = filtered.where(project => project.namedAt.isNotNull())
	if (opts.theme) filtered = filtered.where({ theme: opts.theme })
	if (opts.designStatus) filtered = filtered.where({ designStatus: opts.designStatus })
	if (opts.buildStatus) filtered = filtered.where({ buildStatus: opts.buildStatus })
	if (q) {
		const pattern = containsPattern(q)
		filtered = filtered.where(project =>
			or(
				project.id.eq(q),
				project.title.ilike(pattern),
				project.description.ilike(pattern),
				project.githubRepo.ilike(pattern),
				// The owner's email and Slack id are contact details, so they are matched only for a caller who may see them. A REVIEWER searching for an address gets the same answer whether or not it is registered here.
				project.user.some(user =>
					includePii
						? or(
								user.name.ilike(pattern),
								user.displayName.ilike(pattern),
								user.email.ilike(pattern),
								user.slackId.ilike(pattern),
							)
						: or(user.name.ilike(pattern), user.displayName.ilike(pattern)),
				),
			),
		)
	}
	if (opts.extended)
		filtered = filtered.where(project =>
			or(
				project.submissionExtensionUntil.gt(nowText),
				project.user.some(user => user.submissionExtensionUntil.gt(nowText)),
			),
		)
	if (tier !== undefined)
		filtered = filtered.where(project =>
			// `projectTierId`'s rule in SQL: the reviewer's tier once the design is approved, the maker's request before that. Filtering on `tier` alone would list `tier` values written before any decision, so a maker who moved from an imported Tier 1 to a Tier 2 request would be filed under Tier 1.
			or(
				and(
					project.designStatus.eq(PhaseStatus.approved),
					or(project.tier.eq(tier), and(project.tier.isNull(), project.requestedTier.eq(tier))),
				),
				and(
					project.designStatus.notIn([PhaseStatus.approved]),
					or(project.requestedTier.eq(tier), and(project.requestedTier.isNull(), project.tier.eq(tier))),
				),
			),
		)
	const position = readCursor(opts.cursor)
	// The directory is a page rather than an API, so a cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged =
		position?.at === undefined || position?.at === null
			? filtered
			: filtered.cursor({ id: position.id, updatedAt: formatDbTimestamp(position.at) })
	const rows = await paged
		.limit(opts.limit + 1)
		.select(
			"buildStatus",
			"designStatus",
			"githubRepo",
			"grantUsd",
			"id",
			"requestedTier",
			"starterProjectId",
			"submissionExtensionUntil",
			"theme",
			"tier",
			"title",
			"updatedAt",
		)
		.include("hcbGrantTopUps", topUps =>
			topUps
				.select("id")
				.where({ phase: "DESIGN" })
				.where(topUp => topUp.sentAt.isNotNull()),
		)
		.include("hcbCardGrantExports", exports => exports.select("id").where(row => row.supersededAt.isNull()))
		.include("hcbGrantCards", cards => cards.select("status").where({ phase: Phase.DESIGN }))
		.include("submissions", submissions =>
			submissions
				.select("fundingDeclined", "id", "phase")
				.include("dispute", dispute =>
					dispute
						.select("createdAt", "id", "note", "outcome", "resolvedAt", "resolvedById")
						.include("messages", messages =>
							messages
								.select("body", "createdAt", "fromReviewer", "id")
								.include("author", author => author.select("displayName", "id", "image", "name", "slackId"))
								.orderBy(message => message.createdAt.asc()),
						),
				)
				.orderBy(submission => submission.createdAt.asc()),
		)
		.include("user", user =>
			user.select("displayName", "email", "id", "image", "name", "slackId", "submissionExtensionUntil"),
		)
		.include("workSessions", sessions =>
			sessions
				.select("effectiveDate", "hoursApproved", "hoursClaimed", "id", "phase", "title")
				.where({ deletedAt: null })
				.orderBy([session => session.effectiveDate.asc(), session => session.createdAt.asc()]),
		)
		.all()
	const resolverNames = await disputeResolverNames(rows.flatMap(row => row.submissions))
	const page = pageResult(rows, opts.limit, {
		at: row => parseDbTimestamp(row.updatedAt),
		column: "updatedAt",
		direction: "desc",
	})
	const items = page.items.flatMap(row => {
		// An orphaned project is skipped and logged rather than failing the whole directory.
		if (!row.user) {
			console.error(`[admin-projects] project ${row.id} has no owner; skipped`)
			return []
		}
		// Hand-ins arrive oldest first, so the last design one is the hand-in the funding choice lives on.
		const designSubmission = row.submissions.findLast(submission => submission.phase === Phase.DESIGN)
		return [
			{
				buildStatus: row.buildStatus,
				designFundingDeclined: designSubmission?.fundingDeclined ?? null,
				designStatus: row.designStatus,
				disputes: projectDisputesOf(row.submissions, resolverNames, {
					id: row.user.id,
					image: avatarUrl(row.user),
					name: displayName(row.user),
				}),
				fundingIssued: hasFundingIssued({
					cardStatuses: row.hcbGrantCards.map(card => card.status),
					exported: row.hcbCardGrantExports.length > 0,
					topUpSent: row.hcbGrantTopUps.length > 0,
				}),
				githubRepo: row.githubRepo,
				grantSent: row.hcbGrantTopUps.length > 0,
				grantUsd: row.grantUsd,
				id: row.id,
				latestSubmissionId: row.submissions.at(-1)?.id ?? null,
				requestedTier: row.requestedTier,
				starterProjectId: row.starterProjectId,
				submissionExtensionUntil: parseNullableTimestamp(row.submissionExtensionUntil),
				theme: row.theme,
				tier: row.tier,
				title: row.title,
				updatedAt: parseDbTimestamp(row.updatedAt),
				user: {
					displayName: row.user.displayName,
					email: row.user.email,
					id: row.user.id,
					image: row.user.image,
					name: row.user.name,
					slackId: row.user.slackId,
					submissionExtensionUntil: parseNullableTimestamp(row.user.submissionExtensionUntil),
				},
				workSessions: row.workSessions,
			},
		]
	})
	// The same rule as the user directory: the owner's contact details leave the server for ADMIN/AUDITOR only. A REVIEWER/FULFILLER gets names and roles, with no email or Slack id to scrape.
	return {
		items: includePii
			? items
			: items.map(row =>
					Object.assign(row, {
						disputes: flags?.includeDisputes ? redactDisputeAuthorSlackIds(row.disputes) : [],
						user: Object.assign(row.user, { email: "", slackId: null }),
					}),
				),
		nextCursor: page.nextCursor,
	}
}
