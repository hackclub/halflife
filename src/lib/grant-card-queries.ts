import "server-only"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, PhaseStatus } from "@/lib/enums"
import { type GrantCardBatchSummary, type GrantCardOutcome, toBatchSummary, toOutcome } from "@/lib/grant-card-state"
import db from "@/lib/prisma8"
import { parseNullableTimestamp } from "@/lib/time"

export interface GrantCardBatchDetail extends GrantCardBatchSummary {
	cards: GrantCardOutcome[]
}

export async function getGrantCardBatch(id: string): Promise<GrantCardBatchDetail | null> {
	const row = await db.orm.public.HcbGrantCardBatch.whereUnique({ id }).first()
	if (!row) return null
	const cards = await db.orm.public.HcbGrantCard.where({ batchId: id })
		// Every row in a batch is inserted in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([card => card.createdAt.asc(), card => card.id.asc()])
		.select("amountCents", "error", "hcbCardGrantId", "id", "status", "themeProjectId")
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
	projectId: string
	title: string
}

/** Every card grant HCB has issued, newest first. Returned and cancelled cards are left out: they are no longer live. */
export async function listIssuedGrantCards(): Promise<IssuedGrantCardRow[]> {
	const rows = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
		.orderBy([card => card.issuedAt.desc(), card => card.id.desc()])
		.select("amountCents", "batchId", "hcbCardGrantId", "id", "issuedAt", "themeProjectId")
		.include("themeProject", project => project.select("designStatus", "title"))
		.all()
	return rows.map(card => ({
		amountCents: card.amountCents,
		batchId: card.batchId,
		designApproved: card.themeProject?.designStatus === PhaseStatus.approved,
		hcbCardGrantId: card.hcbCardGrantId,
		id: card.id,
		issuedAt: parseNullableTimestamp(card.issuedAt),
		projectId: card.themeProjectId,
		title: card.themeProject?.title ?? "",
	}))
}
