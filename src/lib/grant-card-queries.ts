import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { displayName } from "@/lib/display-name"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PhaseStatus } from "@/lib/enums"
import { type GrantCardBatchSummary, type GrantCardOutcome, toBatchSummary, toOutcome } from "@/lib/grant-card-state"
import db from "@/lib/prisma8"
import { containsPattern } from "@/lib/text"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

export interface GrantCardBatchDetail extends GrantCardBatchSummary {
	cards: GrantCardOutcome[]
}

export async function getGrantCardBatch(id: string): Promise<GrantCardBatchDetail | null> {
	const row = await db.orm.public.HcbGrantCardBatch.whereUnique({ id }).first()
	if (!row) return null
	const cards = await db.orm.public.HcbGrantCard.where({ batchId: id })
		// Every row in a batch is inserted in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([card => card.createdAt.asc(), card => card.id.asc()])
		.select("amountCents", "error", "hcbCardGrantId", "id", "status", "themeProjectId", "userId")
		.include("themeProject", project => project.select("title"))
		.all()
	return {
		...toBatchSummary(row),
		cards: cards.map(card =>
			Object.assign(toOutcome(card, card.status, card.error, card.hcbCardGrantId), {
				title: card.themeProject?.title ?? "",
			}),
		),
	}
}

export async function listGrantCardBatches(limit = 10): Promise<GrantCardBatchSummary[]> {
	const rows = await db.orm.public.HcbGrantCardBatch.orderBy([
		batch => batch.createdAt.desc(),
		batch => batch.id.desc(),
	])
		.limit(limit)
		.all()
	return rows.map(toBatchSummary)
}

/**
 * How many batches still have rows waiting, so the tab can show the runs that need resuming.
 *
 * A batch settles to COMPLETED, PARTIAL or FAILED once nothing is pending, so PROCESSING is exactly the set a person
 * still has work to do in, however old it is and however many batches have run since.
 */
export async function countIncompleteGrantCardBatches(): Promise<number> {
	const { count } = await db.orm.public.HcbGrantCardBatch.where({
		status: HcbGrantCardBatchStatus.PROCESSING,
	}).aggregate(aggregate => ({ count: aggregate.count() }))
	return count
}

export interface IssuedGrantCardRow {
	amountCents: number
	batchId: string
	/** False for a card kept by an admin's un-approval: the maker still holds it against a design that is not approved. */
	designApproved: boolean
	hcbCardGrantId: string | null
	id: string
	issuedAt: Date | null
	makerName: string
	projectId: string
	title: string
}

/** The issued tab's filters, as the query reads them. They AND together, so a search and a batch and a date range narrow one another. */
export interface IssuedGrantCardFilters {
	batchId?: string
	/** True keeps only cards on approved designs, false only those on designs that are not approved, and nothing keeps both. */
	designApproved?: boolean
	/** Inclusive, from the start of this instant. */
	from?: Date
	q?: string
	/** Exclusive. The page passes the midnight after the chosen "to" day so a single day is included whole. */
	to?: Date
}

/**
 * Every live card grant HCB has issued that the filters match, newest first: the issued cards tab.
 *
 * The search matches what the tab shows and who holds the card: the project title, the project, batch and HCB grant
 * ids, and the maker's name or the email the card was issued to. This page is ADMIN-only, so matching the email
 * opens no oracle a maker could use – the address is never shown here.
 */
/** The most cards one issued-tab render carries. The tab is newest-first with no paging, so an unbounded read would hand the page (and the admin's browser) every live card ever issued; past this the tab says so and the filters narrow it. */
export const ISSUED_CARDS_LIMIT = 500

export async function listIssuedGrantCards(
	filters: IssuedGrantCardFilters = {},
): Promise<{ cards: IssuedGrantCardRow[]; truncated: boolean }> {
	let cards = db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
	if (filters.batchId) cards = cards.where({ batchId: filters.batchId })
	if (filters.designApproved !== undefined)
		cards = cards.where(card =>
			card.themeProject.some(project =>
				filters.designApproved
					? project.designStatus.eq(PhaseStatus.approved)
					: project.designStatus.neq(PhaseStatus.approved),
			),
		)
	if (filters.from || filters.to)
		cards = cards.where(card =>
			and(
				...(filters.from ? [card.issuedAt.gte(formatDbTimestamp(filters.from))] : []),
				...(filters.to ? [card.issuedAt.lt(formatDbTimestamp(filters.to))] : []),
			),
		)
	const term = filters.q?.trim()
	if (term) {
		const pattern = containsPattern(term)
		cards = cards.where(card =>
			or(
				card.themeProjectId.ilike(pattern),
				card.batchId.ilike(pattern),
				card.hcbCardGrantId.ilike(pattern),
				card.email.ilike(pattern),
				card.themeProject.some(project => project.title.ilike(pattern)),
				card.user.some(user => or(user.name.ilike(pattern), user.displayName.ilike(pattern))),
			),
		)
	}
	const rows = await cards
		.orderBy([card => card.issuedAt.desc(), card => card.id.desc()])
		.select("amountCents", "batchId", "hcbCardGrantId", "id", "issuedAt", "themeProjectId")
		.include("themeProject", project => project.select("designStatus", "title"))
		.include("user", user => user.select("displayName", "name"))
		// One past the cap, so truncation is known rather than guessed from the count.
		.limit(ISSUED_CARDS_LIMIT + 1)
		.all()
	const truncated = rows.length > ISSUED_CARDS_LIMIT
	const page = truncated ? rows.slice(0, ISSUED_CARDS_LIMIT) : rows
	return {
		cards: page.map(card => ({
			amountCents: card.amountCents,
			batchId: card.batchId,
			designApproved: card.themeProject?.designStatus === PhaseStatus.approved,
			hcbCardGrantId: card.hcbCardGrantId,
			id: card.id,
			issuedAt: parseNullableTimestamp(card.issuedAt),
			makerName: displayName(card.user, "-"),
			projectId: card.themeProjectId,
			title: card.themeProject?.title ?? "",
		})),
		truncated,
	}
}

export interface IssuedGrantCardCounts {
	/** Every live issued card, whatever the issued tab's filters say: the tab's count is of cards, not of a search. */
	total: number
	/** Live cards whose design is not approved: kept by an admin's un-approval, so the maker still holds them. */
	unapproved: number
}

/** How many cards are live, and how many of those sit on a design that is no longer approved. */
export async function issuedGrantCardCounts(): Promise<IssuedGrantCardCounts> {
	const live = db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
	const [total, unapproved] = await Promise.all([
		live.aggregate(aggregate => ({ count: aggregate.count() })),
		live
			.where(card => card.themeProject.some(project => project.designStatus.neq(PhaseStatus.approved)))
			.aggregate(aggregate => ({ count: aggregate.count() })),
	])
	return { total: total.count, unapproved: unapproved.count }
}

export interface IssuedGrantCardBatchOption {
	createdAt: Date
	id: string
	issuedCount: number
}

/** The batches with at least one live issued card, newest first: the choices in the issued tab's batch filter. */
export async function listIssuedGrantCardBatches(): Promise<IssuedGrantCardBatchOption[]> {
	const rows = await db.orm.public.HcbGrantCardBatch.orderBy([
		batch => batch.createdAt.desc(),
		batch => batch.id.desc(),
	])
		.select("createdAt", "id")
		.include("cards", cards => cards.where({ status: HcbGrantCardStatus.ISSUED }).count())
		.all()
	return rows
		.filter(row => row.cards > 0)
		.map(row => ({ createdAt: parseDbTimestamp(row.createdAt), id: row.id, issuedCount: row.cards }))
}
