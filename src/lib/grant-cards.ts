import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { HcbGrantCardStatus, PayoutSource, Phase, PhaseStatus } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import {
	GRANT_CARD_INVITE_MESSAGE,
	grantCardAmountCents,
	grantCardCapUsd,
	grantCardInstructions,
	grantCardPurpose,
	remainingAfterCancelledCards,
} from "@/lib/grant-card-policy"
import { isWeekOneStarter } from "@/lib/grant-card-preview"
import {
	ABANDONED_CARD_ATTEMPT_MS,
	claimedGrantIds,
	type GrantCardBatchSummary,
	type GrantCardOutcome,
	markAmbiguous,
	markFailed,
	markIssued,
	markSkipped,
	refreshBatch,
	toBatchSummary,
	toOutcome,
} from "@/lib/grant-card-state"
import { isIdentityVerified } from "@/lib/hca-profile"
import {
	cancelCardGrant,
	createCardGrant,
	isHcbConfigured,
	listOrganizationCardGrants,
	readCardGrantSpend,
	reconcileCardGrantIssue,
} from "@/lib/hcb"
import { bareGrantId, refuseCancelOrRecordReturn } from "@/lib/hcb-buffer-topups"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { configuredOrigin } from "@/lib/origin"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/** A batch processes a handful at a time, so one request stays inside the route's own timeout. */
export const GRANT_CARD_CHUNK_SIZE = 5

export interface ProcessGrantCardBatchInput {
	admin: { email: string | null; id: string }
	batchId: string
	limit?: number
}

export interface ProcessGrantCardBatchResult {
	batch: GrantCardBatchSummary
	outcomes: GrantCardOutcome[]
	remaining: number
}

function hcbStatusOf(err: unknown): number | null {
	if (!(err instanceof HttpError) || !isRecord(err.details)) return null
	const status = err.details.hcbStatus
	return typeof status === "number" ? status : null
}

/**
 * Process the next chunk of a batch.
 *
 * A row is claimed with a compare-and-set before HCB is called, so two requests cannot both pay it. A failed create is never retried in place: the reconciliation below either finds the grant HCB made or leaves the row for a human.
 */
export async function processCardGrantBatch(input: ProcessGrantCardBatchInput): Promise<ProcessGrantCardBatchResult> {
	const settings = await getProgramSettings()
	if (settings.payoutSource !== PayoutSource.HCB)
		throw new HttpError("CONFLICT", "Payouts are not set to HCB card grants")
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const batch = await db.orm.public.HcbGrantCardBatch.whereUnique({ id: input.batchId }).first()
	if (!batch) throw new HttpError("NOT_FOUND", "Grant card batch not found")

	const limit = Math.min(Math.max(input.limit ?? GRANT_CARD_CHUNK_SIZE, 1), 20)
	const now = new Date()
	const cutoff = new Date(now.getTime() - ABANDONED_CARD_ATTEMPT_MS)
	const candidates = await db.orm.public.HcbGrantCard.where({
		batchId: input.batchId,
		status: HcbGrantCardStatus.PENDING,
	})
		.where(row => or(row.claimedAt.isNull(), row.claimedAt.lt(formatDbTimestamp(cutoff))))
		// Every row in a batch is inserted in one transaction, so createdAt ties; id keeps the order stable.
		.orderBy([row => row.createdAt.asc(), row => row.id.asc()])
		.limit(limit)
		.select(
			"amountCents",
			"batchId",
			"bomLineCount",
			"claimedAt",
			"createdAt",
			"email",
			"id",
			"purpose",
			"themeProjectId",
			"userId",
		)
		.all()

	const { ip, userAgent } = await requestInfo()
	const outcomes: GrantCardOutcome[] = []
	const titles = new Map<string, string>()
	// Every grant already recorded elsewhere, so a lost response in this chunk cannot claim one of them.
	const claimedGrants = await claimedGrantIds()
	const verified = new Map<string, Promise<boolean>>()
	const isVerified = (userId: string): Promise<boolean> => {
		const cached = verified.get(userId)
		if (cached) return cached
		const pending = isIdentityVerified(userId)
		verified.set(userId, pending)
		return pending
	}

	for (const candidate of candidates) {
		const claimed = await db.orm.public.HcbGrantCard.where({
			id: candidate.id,
			status: HcbGrantCardStatus.PENDING,
		})
			.where(row => or(row.claimedAt.isNull(), row.claimedAt.lt(formatDbTimestamp(cutoff))))
			.updateAndCount({ claimedAt: formatDbTimestamp(now) })
		if (claimed !== 1) continue

		const project = await db.orm.public.ThemeProject.whereUnique({ id: candidate.themeProjectId })
			.select(
				"bomTaxShippingUsd",
				"deletedAt",
				"designStatus",
				"grantUsd",
				"id",
				"starterProjectId",
				"tier",
				"title",
				"userId",
			)
			.include("bomItems", items => items.select("quantity", "unitCostUsd"))
			.include("user", user => user.select("bannedAt", "email", "fraudFlagged", "id", "name", "suspendedUntil"))
			.first()
		if (!project || project.deletedAt || !project.user) {
			await markSkipped(candidate.id, "Project no longer exists")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Project no longer exists", null))
			continue
		}
		titles.set(project.id, project.title)
		if (project.designStatus !== PhaseStatus.approved) {
			await markSkipped(candidate.id, "Design is no longer approved")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Design is no longer approved", null))
			continue
		}
		if (!project.grantUsd) {
			await markSkipped(candidate.id, "Project has no approved grant")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Project has no approved grant", null))
			continue
		}
		const block = payoutBlockReason(project.user)
		if (block) {
			await markSkipped(candidate.id, block)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, block, null))
			continue
		}

		// Either mark, the same as the preview and the un-approval path: a top-up HCB answered for but whose audit write then failed carries only its transaction id, and it is still money that moved.
		const paid = await db.orm.public.HcbGrantTopUp.where({
			phase: Phase.DESIGN,
			themeProjectId: project.id,
		})
			.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
			.first()
		if (paid) {
			await markSkipped(candidate.id, "Already paid by HCB top-up")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Already paid by HCB top-up", null))
			continue
		}

		// A card the maker handed back means the project has already been paid once. Reissuing it is an admin decision, never something a batch does on its own.
		const returnedCard = await db.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.RETURNED,
			themeProjectId: project.id,
		}).first()
		if (returnedCard) {
			const reason = "Already paid: the maker returned an earlier card grant"
			await markSkipped(candidate.id, reason)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, reason, null))
			continue
		}

		// A project in a live CSV export is already claimed for payment, even though that table is not the one this
		// batch's unique index covers. Checking it before the create is what keeps a batch and an export from paying
		// the same project when both were previewed a moment apart.
		const exported = await db.orm.public.HcbCardGrantExportRow.where({ themeProjectId: project.id })
			.where(row => row.supersededAt.isNull())
			.first()
		if (exported) {
			await markSkipped(candidate.id, "Already in an HCB CSV import")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Already in an HCB CSV import", null))
			continue
		}

		const capUsd = grantCardCapUsd(project.grantUsd, project.tier, isWeekOneStarter(project.starterProjectId))
		const fullCents = capUsd === null ? 0 : grantCardAmountCents(project.bomItems, project.bomTaxShippingUsd, capUsd)
		// The same netting the preview did, re-read here: a card cancelled between the two must not be paid twice.
		const cancelledCards = await db.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.CANCELED,
			themeProjectId: project.id,
		})
			.select("spentCents")
			.all()
		const amountCents = remainingAfterCancelledCards(fullCents, cancelledCards)
		if (capUsd === null || amountCents <= 0 || amountCents !== candidate.amountCents) {
			const reason =
				capUsd !== null && amountCents <= 0
					? "An earlier card was cancelled and left nothing to reissue"
					: "BOM total changed since the batch was made"
			await markSkipped(candidate.id, reason)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, reason, null))
			continue
		}

		if (!(await isVerified(project.userId))) {
			await markSkipped(candidate.id, "Maker's identity is not verified")
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.SKIPPED, "Maker's identity is not verified", null))
			continue
		}

		// The purpose the batch recorded, so a retry looks for the card that was really sent. A row from before the purpose named the project has none, and keeps the bare line it was sent with.
		const purpose = candidate.purpose ?? grantCardPurpose()

		// A row that was claimed earlier is a previous attempt, not a fresh one. It may have committed at HCB and lost
		// its response, so find out before sending again. Only an attempt known to be absent may proceed to create.
		if (candidate.claimedAt !== null) {
			const previous = await listOrganizationCardGrants().catch(() => null)
			if (!previous) {
				await markAmbiguous(candidate.id, "The earlier attempt could not be checked against HCB")
				outcomes.push(
					toOutcome(
						candidate,
						HcbGrantCardStatus.AMBIGUOUS,
						"The earlier attempt could not be checked against HCB",
						null,
					),
				)
				continue
			}
			const reconciled = reconcileCardGrantIssue(
				previous,
				{
					amountCents,
					attemptedAt: parseDbTimestamp(candidate.claimedAt),
					email: project.user.email,
					purpose,
				},
				claimedGrants,
			)
			if (reconciled.kind === "landed") {
				const grant = previous.kind === "listed" ? previous.rows.find(row => row.id === reconciled.grantId) : undefined
				if (grant) {
					await markIssued(
						{ amountCents, batchId: candidate.batchId, id: candidate.id, projectId: project.id, purpose },
						{ cardId: grant.cardId, id: grant.id, status: grant.status },
						input.admin,
						{ ip, userAgent },
					)
					claimedGrants.add(bareGrantId(grant.id))
					outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
					continue
				}
			}
			if (reconciled.kind === "ambiguous") {
				await markAmbiguous(candidate.id, "The earlier attempt may have created a grant. Check HCB before retrying")
				outcomes.push(
					toOutcome(
						candidate,
						HcbGrantCardStatus.AMBIGUOUS,
						"The earlier attempt may have created a grant. Check HCB before retrying",
						null,
					),
				)
				continue
			}
		}

		try {
			const grant = await createCardGrant({
				amountCents,
				email: project.user.email,
				instructions: grantCardInstructions(project.title, project.id, configuredOrigin()),
				inviteMessage: GRANT_CARD_INVITE_MESSAGE,
				purpose,
			})
			const responseEmail = grant.email?.trim().toLowerCase()
			const wrongAmount = grant.amountCents !== amountCents
			if (wrongAmount || !responseEmail || responseEmail !== project.user.email.trim().toLowerCase()) {
				// The money has moved. Cancel it if HCB will let us, and never let this look like a clean issue. The grant id
				// stays in the reason so a cancel HCB refused is still findable after the page is reloaded.
				await cancelCardGrant(grant.id).catch(() => undefined)
				const reason = wrongAmount
					? `HCB issued grant ${grant.id} for ${formatUsd(grant.amountCents / 100)} instead of ${formatUsd(amountCents / 100)}. Check it on HCB before retrying`
					: `HCB reported a different owner for grant ${grant.id}. Cancel it on HCB and check before retrying`
				await markAmbiguous(candidate.id, reason)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, reason, grant.id))
				continue
			}

			await markIssued(
				{
					amountCents,
					batchId: candidate.batchId,
					id: candidate.id,
					projectId: project.id,
					purpose,
				},
				{ cardId: grant.cardId, id: grant.id, status: grant.status },
				input.admin,
				{ ip, userAgent },
			)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
		} catch (err) {
			const status = hcbStatusOf(err)
			const message = messageOf(err)
			// A 4xx is HCB refusing the request, not losing its answer. A 5xx, timeout or network failure can have committed.
			if (status !== null && status >= 400 && status < 500) {
				await markFailed(candidate.id, message)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null))
				continue
			}

			// Ask HCB what the attempt left behind before deciding whether a retry is safe.
			const list = await listOrganizationCardGrants().catch(() => null)
			if (!list) {
				await markAmbiguous(candidate.id, `${message}. HCB could not be read afterwards`)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null))
				continue
			}
			const reconciled = reconcileCardGrantIssue(
				list,
				{
					amountCents,
					attemptedAt: parseDbTimestamp(candidate.claimedAt ?? candidate.createdAt),
					email: project.user.email,
					purpose,
				},
				claimedGrants,
			)
			if (reconciled.kind === "landed") {
				const grant = list.kind === "listed" ? list.rows.find(row => row.id === reconciled.grantId) : undefined
				if (grant) {
					await markIssued(
						{
							amountCents,
							batchId: candidate.batchId,
							id: candidate.id,
							projectId: project.id,
							purpose,
						},
						{ cardId: grant.cardId, id: grant.id, status: grant.status },
						input.admin,
						{ ip, userAgent },
					)
					claimedGrants.add(bareGrantId(grant.id))
					outcomes.push(toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id))
					continue
				}
			}
			if (reconciled.kind === "absent") {
				await markFailed(candidate.id, `${message}. No matching grant landed`)
				outcomes.push(toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null))
				continue
			}

			await markAmbiguous(candidate.id, `${message}. Check the grant on HCB before retrying`)
			outcomes.push(toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null))
		}
	}

	for (const outcome of outcomes) outcome.title = titles.get(outcome.projectId) ?? outcome.title

	const summary = await refreshBatch(input.batchId)
	return { batch: summary, outcomes, remaining: await remainingCount(input.batchId) }
}

async function remainingCount(batchId: string): Promise<number> {
	const { count } = await db.orm.public.HcbGrantCard.where({
		batchId,
		status: HcbGrantCardStatus.PENDING,
	}).aggregate(a => ({ count: a.count() }))
	return count
}

/** Re-read an ambiguous attempt against HCB. A match is marked issued; no match makes it retryable. */
export async function reconcileGrantCard(
	id: string,
	admin: { email: string | null; id: string },
): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (
		row.status === HcbGrantCardStatus.ISSUED
		|| row.status === HcbGrantCardStatus.CANCELED
		|| row.status === HcbGrantCardStatus.RETURNED
	)
		return toOutcome(row, row.status, row.error, row.hcbCardGrantId)
	// A pending row may be in another request's hands right now; reconciling it could race the create and mark it failed
	// while HCB issues the grant. Only the two states the UI offers can be checked.
	if (row.status !== HcbGrantCardStatus.AMBIGUOUS && row.status !== HcbGrantCardStatus.FAILED)
		throw new HttpError("CONFLICT", "Only an ambiguous or failed grant can be checked against HCB")

	const list = await listOrganizationCardGrants()
	const reconciled = reconcileCardGrantIssue(
		list,
		{
			amountCents: row.amountCents,
			attemptedAt: parseDbTimestamp(row.claimedAt ?? row.createdAt),
			email: row.email,
			purpose: row.purpose ?? grantCardPurpose(),
		},
		await claimedGrantIds(),
	)
	if (reconciled.kind === "landed") {
		const grant = list.kind === "listed" ? list.rows.find(candidate => candidate.id === reconciled.grantId) : undefined
		if (!grant) throw new HttpError("CONFLICT", "HCB named a grant Half Life could not read")
		const { ip, userAgent } = await requestInfo()
		await markIssued(
			{
				amountCents: row.amountCents,
				batchId: row.batchId,
				id: row.id,
				projectId: row.themeProjectId,
				purpose: row.purpose,
			},
			{ cardId: grant.cardId, id: grant.id, status: grant.status },
			admin,
			{ ip, userAgent },
		)
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.ISSUED, null, grant.id)
	}
	if (reconciled.kind === "absent") {
		await markFailed(row.id, "No matching grant landed. It is safe to retry")
		await refreshBatch(row.batchId)
		return toOutcome(row, HcbGrantCardStatus.FAILED, "No matching grant landed. It is safe to retry", null)
	}
	await markAmbiguous(row.id, "More than one matching grant, or HCB could not be read. Check HCB before retrying")
	await refreshBatch(row.batchId)
	return toOutcome(
		row,
		HcbGrantCardStatus.AMBIGUOUS,
		"More than one matching grant, or HCB could not be read. Check HCB before retrying",
		null,
	)
}

/** Cancel a live grant and record the refund of its remaining balance. */
export async function cancelGrantCard(
	id: string,
	admin: { email: string | null; id: string },
): Promise<GrantCardOutcome> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (!row.hcbCardGrantId) throw new HttpError("CONFLICT", "This grant has no HCB id to cancel")
	if (row.status === HcbGrantCardStatus.CANCELED)
		return toOutcome(row, HcbGrantCardStatus.CANCELED, row.error, row.hcbCardGrantId)
	// A returned card is already settled: the maker gave the balance back. Writing CANCELED over it would drop the record of that return.
	if (row.status === HcbGrantCardStatus.RETURNED)
		throw new HttpError("CONFLICT", "The maker already returned this grant")

	// Read the spend before cancelling: HCB returns the unspent balance to the org on cancel, so afterwards there is
	// no way to tell how much of the card was used. A number we cannot read means the project would be payable in
	// full again, so the cancellation is refused rather than recorded blind.
	//
	// It is written to the row before HCB is called, and a retry uses what is already there. HCB cannot be un-cancelled, so the pair cannot be made atomic; recording the figure first means a failure between the two leaves a cancelled card whose spend is still known, rather than one that has to be read from a card that is gone.
	const knownSpent = row.spentCents
	const spend = knownSpent === null ? await readCardGrantSpend(row.hcbCardGrantId) : null
	const spentCents =
		knownSpent
		?? spend?.spentCents
		?? (spend?.amountCents !== null && spend?.amountCents !== undefined && spend.balanceCents !== null
			? Math.max(0, spend.amountCents - spend.balanceCents)
			: null)
	if (spentCents === null)
		throw new HttpError(
			"CONFLICT",
			"HCB could not say what this card has spent, so cancelling it would make the project payable in full again. Try again once HCB answers.",
		)
	if (knownSpent === null) await db.orm.public.HcbGrantCard.where({ id }).update({ spentCents })

	try {
		await cancelCardGrant(row.hcbCardGrantId)
	} catch (err) {
		await refuseCancelOrRecordReturn(err, "project", id, row.hcbCardGrantId)
	}
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await tx.orm.public.HcbGrantCard.where({ id }).update({
			canceledAt: formatDbTimestamp(new Date()),
			hcbStatus: "canceled",
			spentCents,
			status: HcbGrantCardStatus.CANCELED,
		})
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_CANCEL_GRANT_CARD,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: { amountCents: row.amountCents, grantId: row.hcbCardGrantId, spentCents },
			targetId: row.themeProjectId,
			targetType: "ThemeProject",
			userAgent,
		})
	})
	await refreshBatch(row.batchId)
	return toOutcome(row, HcbGrantCardStatus.CANCELED, null, row.hcbCardGrantId)
}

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

export interface IssuedGrantCardRow {
	amountCents: number
	batchId: string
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
		.include("themeProject", project => project.select("title"))
		.all()
	return rows.map(card => ({
		amountCents: card.amountCents,
		batchId: card.batchId,
		hcbCardGrantId: card.hcbCardGrantId,
		id: card.id,
		issuedAt: parseNullableTimestamp(card.issuedAt),
		projectId: card.themeProjectId,
		title: card.themeProject?.title ?? "",
	}))
}
