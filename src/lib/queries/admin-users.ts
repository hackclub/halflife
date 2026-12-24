import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { avatarUrl } from "@/lib/avatar"
import { type Balances, getBalances, type LedgerEntryRow } from "@/lib/currency"
import { displayName } from "@/lib/display-name"
import { Phase, type Role } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { hasFundingIssued } from "@/lib/funding-state"
import { pageResult, readCursor } from "@/lib/pagination"
import { getPrinterQualification, type PrinterAwardResponse, type PrinterQualification } from "@/lib/printer"
import db from "@/lib/prisma8"
import {
	disputeResolverNames,
	type ProjectDirectoryDispute,
	projectDisputesOf,
	redactDisputeAuthorSlackIds,
} from "@/lib/queries/admin-projects"
import { withFields } from "@/lib/rows"
import { containsPattern } from "@/lib/text"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** One row of the admin user directory, with contact and risk fields blanked unless the caller may see PII. */
export interface DirectoryUser {
	bannedAt: string | null
	createdAt: Date
	displayName: string | null
	email: string
	fraudFlagged: boolean
	id: string
	name: string | null
	roles: { role: Role }[]
	slackId: string | null
	suspendedUntil: string | null
	verificationStatus: string | null
}

/**
 * The directory's account-state filters. Each names one thing an admin goes looking for: an account that needs a decision, not one of every kind at once.
 */
export const USER_STATES = ["all", "flagged", "banned", "suspended", "unverified"] as const
export type UserState = (typeof USER_STATES)[number]

export async function listUsers(
	opts: { q?: string; state?: UserState; verified?: string; cursor?: string; limit: number },
	flags?: { includePii?: boolean },
): Promise<{ items: DirectoryUser[]; nextCursor: string | null }> {
	const includePii = flags?.includePii ?? false
	// The filters that pick out fraud flags or identity status are a list of who is flagged or unverified. Blanking the values on the way out does not stop the list itself being the leak, so they are refused for callers without PII rather than served with the values hidden.
	const piiFilter = opts.state === "flagged" || opts.state === "unverified" || opts.verified !== undefined
	if (!includePii && piiFilter)
		throw new HttpError("FORBIDDEN", "Only admins and auditors can filter by fraud or verification status")
	const ordered = db.orm.public.User.orderBy([user => user.createdAt.desc(), user => user.id.desc()])
	// Without PII the search box matches names only. Matching an address or a Slack id would turn the directory into a registration oracle: anybody holding VIEW_USERS could confirm whether a given person has an account here.
	const term = opts.q
	const pattern = term === undefined ? null : containsPattern(term)
	const searched =
		pattern === null
			? ordered
			: ordered.where(user =>
					or(
						user.name.ilike(pattern),
						user.displayName.ilike(pattern),
						// The PII columns are only searched when the caller may see them, per the rule above.
						...(includePii ? [user.email.ilike(pattern), user.slackId.ilike(pattern)] : []),
					),
				)
	const state = opts.state ?? "all"
	const now = new Date()
	const filtered =
		state === "flagged"
			? searched.where(user => user.fraudFlagged.eq(true))
			: state === "banned"
				? searched.where(user => user.bannedAt.isNotNull())
				: state === "suspended"
					? searched.where(user => user.suspendedUntil.gt(formatDbTimestamp(now)))
					: state === "unverified"
						? searched.where(user => or(user.verificationStatus.isNull(), user.verificationStatus.neq("verified")))
						: searched
	// HCA's own word for the identity status, as the directory's badge shows it. "unknown" is an account HCA has never answered for, which is a null column rather than the string.
	const { verified } = opts
	const matched =
		verified === undefined
			? filtered
			: verified === "unknown"
				? filtered.where(user => user.verificationStatus.isNull())
				: filtered.where({ verificationStatus: verified })
	const position = readCursor(opts.cursor)
	// The directory is rendered as a page as well as served as an API, so a cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const paged =
		position?.at === undefined || position?.at === null
			? matched
			: matched.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
	const rows = await paged
		.limit(opts.limit + 1)
		.select(
			"bannedAt",
			"createdAt",
			"displayName",
			"email",
			"fraudFlagged",
			"id",
			"name",
			"slackId",
			"suspendedUntil",
			"verificationStatus",
		)
		.include("roles", roles => roles.select("role"))
		.all()
	const page = pageResult(rows, opts.limit, {
		at: row => parseDbTimestamp(row.createdAt),
		column: "createdAt",
		direction: "desc",
	})
	const items = page.items.map(row => withFields(row, { createdAt: parseDbTimestamp(row.createdAt) }))
	// Contact + risk fields only leave the server for ADMIN/AUDITOR. REVIEWER/FULFILLER get the directory (names + roles) with no emails, Slack ids or fraud flags to scrape. Callers pass includePii explicitly; the default is stripped.
	return {
		items: includePii
			? items
			: items.map(row =>
					Object.assign(row, { email: "", fraudFlagged: false, slackId: null, verificationStatus: null }),
				),
		nextCursor: page.nextCursor,
	}
}

/** The admin user profile: the selected columns plus money sections both branches fill. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns. */
export interface UserDetail {
	createdAt: Date
	displayName: string | null
	email: string
	fraudFlagged: boolean
	hackatimeUserId: string | null
	id: string
	joinedProgramAt: Date | null
	name: string | null
	/** The award without the on-file flag or the buyer: this profile names the owner itself. */
	printerAward: Omit<PrinterAwardResponse, "addressOnFile" | "user"> | null
	roles: { grantedAt: string; grantedBy: string | null; role: Models.public_UserRole["role"] }[]
	slackDisplayName: string | null
	slackId: string | null
	submissionExtensionUntil: Date | null
	themeProjects: {
		approvedHours: number | null
		buildCoins: number | null
		buildStatus: Models.public_ThemeProject["buildStatus"]
		designBankedCoins: number | null
		designSpendableCoins: number | null
		designStatus: Models.public_ThemeProject["designStatus"]
		/** Whether the maker declined parts funding on the newest design hand-in. Null until a design has been handed in. */
		designFundingDeclined: boolean | null
		/** The disputes raised on this project's hand-ins, oldest hand-in first. */
		disputes: ProjectDirectoryDispute[]
		/** Whether the design's funding has already been issued, so its funding choice can no longer change. */
		fundingIssued: boolean
		grantUsd: number | null
		hcbGrantCards: { hcbCardGrantId: string | null; id: string; status: string }[]
		hcbGrantTopUps: { id: string }[]
		id: string
		/** The newest hand-in, whose review page is what the project's link to the review platform opens. */
		latestSubmissionId: string | null
		requestedTier: number | null
		starterProjectId: string | null
		submissionExtensionUntil: Date | null
		theme: Models.public_ThemeProject["theme"]
		tier: number | null
		title: string
		/** The project's live journal entries, oldest first. */
		workSessions: UserDetailSession[]
	}[]
	verificationStatus: string | null
	weekExtensions: { submissionExtensionUntil: Date; week: number }[]
}

/** One journal entry as the user page lists it, so an admin can find and correct its hours. */
export interface UserDetailSession {
	effectiveDate: string | null
	hoursApproved: number | null
	hoursClaimed: number
	id: string
	phase: Models.public_WorkSession["phase"]
	title: string
}

/** The 25 most recent orders on the user page: number, item, credit total and status only. */
export interface UserDetailOrder {
	id: string
	itemNameSnapshot: string
	orderNumber: number
	status: Models.public_ShopOrder["status"]
	totalCredits: number
}

export async function getUserDetail(
	userId: string,
	flags?: { includeDisputes?: boolean; includeSensitive?: boolean },
): Promise<{
	user: UserDetail
	balances: Balances
	ledger: LedgerEntryRow[]
	orders: UserDetailOrder[]
	printer: PrinterQualification
} | null> {
	const includeSensitive = flags?.includeSensitive ?? false
	const row = await db.orm.public.User.whereUnique({ id: userId })
		.select(
			"createdAt",
			"displayName",
			"email",
			"fraudFlagged",
			"hackatimeUserId",
			"id",
			"joinedProgramAt",
			"name",
			"slackDisplayName",
			"slackId",
			"submissionExtensionUntil",
			"verificationStatus",
		)
		.include("printerAward", award =>
			award.select(
				"addressLockedAt",
				"deliveredAt",
				"id",
				"qualifiedAt",
				"revokedAt",
				"revokedReason",
				"shippedAt",
				"status",
				"trackingCarrier",
				"trackingNumber",
			),
		)
		.include("roles", roles => roles.select("grantedAt", "grantedBy", "role"))
		.include("themeProjects", projects =>
			projects
				.select(
					"approvedHours",
					"buildCoins",
					"buildStatus",
					"designBankedCoins",
					"designSpendableCoins",
					"designStatus",
					"grantUsd",
					"id",
					"requestedTier",
					"starterProjectId",
					"submissionExtensionUntil",
					"theme",
					"tier",
					"title",
				)
				.where({ deletedAt: null })
				.include("hcbGrantCards", cards =>
					cards
						.select("hcbCardGrantId", "id", "status")
						.where({ phase: "DESIGN" })
						.where(card => card.supersededAt.isNull()),
				)
				.include("hcbGrantTopUps", topUps =>
					topUps
						.select("id")
						.where({ phase: "DESIGN" })
						.where(topUp => topUp.sentAt.isNotNull()),
				)
				.include("hcbCardGrantExports", exports => exports.select("id").where(entry => entry.supersededAt.isNull()))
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
				.include("workSessions", sessions =>
					sessions
						.select("effectiveDate", "hoursApproved", "hoursClaimed", "id", "phase", "title")
						.where({ deletedAt: null })
						.orderBy([session => session.effectiveDate.asc(), session => session.createdAt.asc()]),
				),
		)
		.include("weekExtensions", extensions =>
			extensions.select("submissionExtensionUntil", "week").orderBy(extension => extension.week.asc()),
		)
		.first()
	if (!row) return null
	const resolverNames = await disputeResolverNames(row.themeProjects.flatMap(project => project.submissions))
	const user: UserDetail = {
		createdAt: parseDbTimestamp(row.createdAt),
		displayName: row.displayName,
		email: row.email,
		fraudFlagged: row.fraudFlagged,
		hackatimeUserId: row.hackatimeUserId,
		id: row.id,
		joinedProgramAt: parseNullableTimestamp(row.joinedProgramAt),
		name: row.name,
		printerAward: row.printerAward
			? {
					...row.printerAward,
					addressLockedAt: parseNullableTimestamp(row.printerAward.addressLockedAt),
					deliveredAt: parseNullableTimestamp(row.printerAward.deliveredAt),
					qualifiedAt: parseDbTimestamp(row.printerAward.qualifiedAt),
					revokedAt: parseNullableTimestamp(row.printerAward.revokedAt),
					shippedAt: parseNullableTimestamp(row.printerAward.shippedAt),
				}
			: null,
		roles: row.roles,
		slackDisplayName: row.slackDisplayName,
		slackId: row.slackId,
		submissionExtensionUntil: parseNullableTimestamp(row.submissionExtensionUntil),
		themeProjects: row.themeProjects.map(({ submissions, ...project }) => {
			// Hand-ins arrive oldest first, so the last design one is the hand-in the funding choice lives on.
			const designSubmission = submissions.findLast(submission => submission.phase === Phase.DESIGN)
			return {
				...project,
				designFundingDeclined: designSubmission?.fundingDeclined ?? null,
				disputes: projectDisputesOf(submissions, resolverNames, {
					id: row.id,
					image: avatarUrl(row),
					name: displayName(row),
				}),
				fundingIssued: hasFundingIssued({
					cardStatuses: project.hcbGrantCards.map(card => card.status),
					exported: project.hcbCardGrantExports.length > 0,
					topUpSent: project.hcbGrantTopUps.length > 0,
				}),
				latestSubmissionId: submissions.at(-1)?.id ?? null,
				submissionExtensionUntil: parseNullableTimestamp(project.submissionExtensionUntil),
			}
		}),
		verificationStatus: row.verificationStatus,
		weekExtensions: row.weekExtensions.map(extension => ({
			submissionExtensionUntil: parseDbTimestamp(extension.submissionExtensionUntil),
			week: extension.week,
		})),
	}

	// Ledger, balances and order history only leave the server for ADMIN/AUDITOR – a FULFILLER (shipping role) needs the fulfilment sheet, not someone's full credit history. Stripped callers get the profile with contact/risk fields redacted and empty money sections.
	if (!includeSensitive) {
		const printer = await getPrinterQualification(userId)
		return {
			balances: { banked: 0, spendable: 0, total: 0 },
			ledger: [],
			orders: [],
			printer,
			user: {
				...user,
				email: "",
				fraudFlagged: false,
				hackatimeUserId: null,
				// The award's tracking and the projects' money are ADMIN/AUDITOR material too. A FULFILLER ships from the printer-award sheet, which has its own query, not from a participant's profile.
				printerAward: null,
				slackDisplayName: null,
				slackId: null,
				themeProjects: user.themeProjects.map(project => ({
					...project,
					approvedHours: null,
					buildCoins: null,
					designBankedCoins: null,
					designFundingDeclined: null,
					designSpendableCoins: null,
					// Dispute authors are other people: their Slack IDs are contact details too, not part of this profile's.
					disputes: flags?.includeDisputes ? redactDisputeAuthorSlackIds(project.disputes) : [],
					fundingIssued: false,
					grantUsd: null,
				})),
				verificationStatus: null,
			},
		}
	}

	const [balances, ledgerRows, orders, printer] = await Promise.all([
		db.transaction(tx => getBalances(tx, userId)),
		db.orm.public.LedgerEntry.where({ userId })
			.orderBy([entry => entry.createdAt.desc(), entry => entry.id.desc()])
			.limit(50)
			.all(),
		db.orm.public.ShopOrder.where({ userId })
			.orderBy(order => order.placedAt.desc())
			// The user page lists the number, item, credit total and status only; internal cost and encrypted columns are not part of VIEW_USERS.
			.select("id", "itemNameSnapshot", "orderNumber", "status", "totalCredits")
			.limit(25)
			.all(),
		getPrinterQualification(userId),
	])

	const ledger: LedgerEntryRow[] = ledgerRows.map(entry =>
		withFields(entry, { createdAt: parseDbTimestamp(entry.createdAt) }),
	)
	return { balances, ledger, orders, printer, user }
}
