import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { HcbGrantCardBatchStatus, HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import {
	GRANT_CARD_INVITE_MESSAGE,
	grantCardInstructions,
	grantCardPurpose,
	grantReturnCapUsd,
} from "@/lib/grant-card-policy"
import {
	ABANDONED_CARD_ATTEMPT_MS,
	claimedGrantIds,
	markAmbiguous,
	markFailed,
	markIssued,
	reconcileAttemptAgainstList,
	refreshBatch,
} from "@/lib/grant-card-state"
import { grantReturnCoins } from "@/lib/grant-return-coins"
import { refundPaidAsTopUpCoins } from "@/lib/grant-return-topups"
import { isIdentityVerified } from "@/lib/hca-profile"
import { createCardGrant, type HcbCardGrantSummary, isHcbRefusal, listOrganizationCardGrants } from "@/lib/hcb"
import type { SweptRefund } from "@/lib/hcb-buffer-topups"
import { bareGrantId } from "@/lib/hcb-grant-url"
import { payoutBlockReason } from "@/lib/moderation"
import { notifyFundingIssued } from "@/lib/notifications"
import { configuredOrigin } from "@/lib/origin"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/** Below this a refund is not worth a card, and is less than one coin. */
export const MIN_REISSUE_CENTS = 100

export interface ReissueOutcome {
	amountCents: number
	/** Why no card was issued, or null when one was (or would be, on a dry run). */
	reason: string | null
	returnedCardId: string
	themeProjectId: string
}

export interface ReissueResult {
	/** Projects owed a refund that has no card yet, which the coin pass must not pay. */
	held: Set<string>
	/** The refund owed on each of those projects' returned cards, by card row id. */
	heldRefunds: Map<string, number>
	outcomes: ReissueOutcome[]
}

const findCard = (id: string) => db.orm.public.HcbGrantCard.whereUnique({ id }).first()

const findReissue = (reissueOfId: string) => db.orm.public.HcbGrantCard.where({ reissueOfId }).first()

const findProject = (id: string) =>
	db.orm.public.ThemeProject.whereUnique({ id })
		.select("deletedAt", "designStatus", "grantUsd", "id", "tier", "title")
		.include("user", user => user.select("bannedAt", "fraudFlagged", "id", "suspendedUntil"))
		.first()

export type CardRow = NonNullable<Awaited<ReturnType<typeof findCard>>>
type Project = NonNullable<Awaited<ReturnType<typeof findProject>>>

/** A reissue row in one of these states is finished, or is waiting for a person. */
const SETTLED: ReadonlySet<HcbGrantCardStatus> = new Set([
	HcbGrantCardStatus.ISSUED,
	HcbGrantCardStatus.RETURNED,
	HcbGrantCardStatus.CANCELED,
])

/** Whether coins already paid for this design cover the refund, so that a card would pay it a second time. */
async function refundPaidAsCoins(project: Project, returned: CardRow, refund: SweptRefund): Promise<boolean> {
	const paid = (
		await db.orm.public.LedgerEntry.where({ kind: LedgerKind.GRANT_RETURN_COINS, themeProjectId: project.id })
			.select("amount")
			.all()
	).reduce((sum, row) => sum + row.amount, 0)
	const capUsd = grantReturnCapUsd(project.grantUsd, project.tier)
	if (paid <= 0 || capUsd === null) return paid > 0
	const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: project.id })
		.select("id", "spentCents")
		.all()
	const spent = cards.reduce(
		(sum, card) => sum + ((card.id === returned.id ? refund.spentCents : null) ?? card.spentCents ?? 0),
		0,
	)
	return paid > grantReturnCoins(capUsd, spent + refund.refundCents)
}

/** Why the refund may not be sent as a new card, or null. */
async function blockedReason(project: Project, returned: CardRow, refund: SweptRefund): Promise<string | null> {
	if (project.deletedAt || !project.user) return "Project no longer exists"
	if (project.designStatus !== PhaseStatus.approved) return "Design is no longer approved"
	const blocked = payoutBlockReason(project.user)
	if (blocked !== null) return blocked
	const declined = await db.orm.public.PhaseSubmission.where({
		fundingDeclined: true,
		phase: Phase.DESIGN,
		themeProjectId: project.id,
	})
		.select("id")
		.first()
	if (declined) return "Parts funding was declined"
	const live = await db.orm.public.HcbGrantCard.where({ phase: returned.phase, themeProjectId: project.id })
		.where(card => card.supersededAt.isNull())
		.where(card =>
			card.status.in([HcbGrantCardStatus.PENDING, HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]),
		)
		.select("reissueOfId")
		.all()
	if (live.some(card => card.reissueOfId !== returned.id)) return "The project already has another card"
	if (await refundPaidAsCoins(project, returned, refund)) return "The refund was already paid as coins"
	const spentCents = refund.spentCents ?? returned.spentCents
	if (await refundPaidAsTopUpCoins(project.id, { id: returned.id, spentCents }, refund.refundCents))
		return "The refund was already paid as coins"
	if (!(await isIdentityVerified(project.user.id))) return "Maker's identity is not verified"
	return null
}

/** The row for this reissue, claimed for one attempt, with when the previous attempt started. Null when another run holds it. */
export async function claimRow(
	returned: CardRow,
	amountCents: number,
	existing: CardRow | null,
): Promise<{ attemptedAt: string | null; row: CardRow } | null> {
	const now = new Date()
	const claimedAt = formatDbTimestamp(now)
	if (existing) {
		const cutoff = formatDbTimestamp(new Date(now.getTime() - ABANDONED_CARD_ATTEMPT_MS))
		const claimed = await db.orm.public.HcbGrantCard.where({ id: existing.id, status: existing.status })
			.where(card => or(card.claimedAt.isNull(), card.claimedAt.lt(cutoff)))
			.updateAndCount({ claimedAt, status: HcbGrantCardStatus.PENDING })
		return claimed === 1 ? { attemptedAt: existing.claimedAt, row: existing } : null
	}
	const row = await db.transaction(async tx => {
		const batch = await tx.orm.public.HcbGrantCardBatch.create({
			createdById: null,
			fingerprint: `reissue:${returned.id}`,
			status: HcbGrantCardBatchStatus.PROCESSING,
			totalCents: amountCents,
		})
		return tx.orm.public.HcbGrantCard.create({
			amountCents,
			batchId: batch.id,
			bomLineCount: returned.bomLineCount,
			claimedAt,
			email: returned.email,
			grantUsdCents: returned.grantUsdCents,
			phase: returned.phase,
			purpose: returned.purpose ?? grantCardPurpose(),
			reissueOfId: returned.id,
			themeProjectId: returned.themeProjectId,
			userId: returned.userId,
		})
	})
	return { attemptedAt: null, row }
}

async function recordIssued(row: CardRow, grant: HcbCardGrantSummary): Promise<void> {
	await markIssued(
		{
			amountCents: row.amountCents,
			batchId: row.batchId,
			id: row.id,
			projectId: row.themeProjectId,
			purpose: row.purpose,
		},
		{ cardId: grant.cardId, id: grant.id, status: grant.status },
		{ email: null, id: null },
		{ ip: null, userAgent: null },
		false,
	)
	await notifyFundingIssued({ amountCents: row.amountCents, phase: row.phase, themeProjectId: row.themeProjectId })
}

export interface UnsentCard {
	/** True when HCB may hold the grant anyway, so nothing may be given back for it. */
	mayHaveLanded: boolean
	reason: string
}

/** Sends the claimed row's card, after checking that an earlier attempt did not already. Returns why not, or null. */
export async function sendCard(row: CardRow, attemptedAt: string | null, title: string): Promise<UnsentCard | null> {
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		return { mayHaveLanded: attemptedAt !== null, reason: "HCB's card grant list could not be read" }
	const email = row.email.trim().toLowerCase()
	const purpose = row.purpose ?? grantCardPurpose()
	if (attemptedAt !== null) {
		const earlier = await reconcileAttemptAgainstList(list, {
			amountCents: row.amountCents,
			attemptedAt: parseDbTimestamp(attemptedAt),
			email: row.email,
			purpose,
		})
		if (earlier.kind === "landed" && earlier.grant) {
			await recordIssued(row, earlier.grant)
			return null
		}
		if (earlier.kind !== "absent") {
			const reason = "The earlier attempt may have created a grant. Check HCB before retrying"
			await markAmbiguous(row.id, reason)
			return { mayHaveLanded: true, reason }
		}
	}
	// A card a person already sent by hand has no row here.
	const claimed = await claimedGrantIds()
	const byHand = list.rows.some(
		grant =>
			grant.status === "active" && grant.email?.trim().toLowerCase() === email && !claimed.has(bareGrantId(grant.id)),
	)
	if (byHand) {
		const reason = "HCB already holds an active grant for this maker that the site did not issue"
		await markFailed(row.id, reason)
		return { mayHaveLanded: false, reason }
	}
	try {
		const grant = await createCardGrant({
			amountCents: row.amountCents,
			email: row.email,
			instructions: grantCardInstructions(title, row.themeProjectId, configuredOrigin()),
			inviteMessage: GRANT_CARD_INVITE_MESSAGE,
			purpose,
		})
		if (grant.amountCents !== row.amountCents || grant.email?.trim().toLowerCase() !== email) {
			const reason = `HCB issued grant ${grant.id} with a different amount or owner. Check it on HCB`
			await markAmbiguous(row.id, reason)
			return { mayHaveLanded: true, reason }
		}
		await recordIssued(row, grant)
		return null
	} catch (err) {
		// Left FAILED for the next run, which reads HCB before it sends again.
		const reason = messageOf(err)
		await markFailed(row.id, reason)
		return { mayHaveLanded: !isHcbRefusal(err), reason }
	}
}

/**
 * Sends each swept refund to its maker as a new card with the returned card's details.
 *
 * One returned card is reissued once. A reissued card that is itself returned and refunded is reissued in turn.
 */
export async function reissueRefundedCards(input: {
	dryRun: boolean
	refunds: readonly SweptRefund[]
}): Promise<ReissueResult> {
	const result: ReissueResult = { held: new Set(), heldRefunds: new Map(), outcomes: [] }
	for (const refund of input.refunds) {
		if (refund.refundCents < MIN_REISSUE_CENTS) continue
		const returned = await findCard(refund.cardRowId)
		if (!returned || returned.phase !== Phase.DESIGN || returned.supersededAt !== null) continue
		const existing = await findReissue(returned.id)
		if (existing && SETTLED.has(existing.status)) continue

		const report = (reason: string | null): void => {
			if (reason !== null) result.held.add(returned.themeProjectId)
			result.outcomes.push({
				amountCents: refund.refundCents,
				reason,
				returnedCardId: returned.id,
				themeProjectId: returned.themeProjectId,
			})
		}
		// Held even on success: the coin pass must not run ahead of the new row.
		result.held.add(returned.themeProjectId)
		result.heldRefunds.set(returned.id, refund.refundCents)
		if (existing?.status === HcbGrantCardStatus.AMBIGUOUS) {
			report("Needs a person to check HCB")
			continue
		}
		const project = await findProject(returned.themeProjectId)
		const blocked = project ? await blockedReason(project, returned, refund) : "Project no longer exists"
		if (blocked !== null || !project) {
			report(blocked)
			continue
		}
		if (input.dryRun) {
			report(null)
			continue
		}
		const claim = await claimRow(returned, refund.refundCents, existing)
		if (!claim) continue
		const unsent = await sendCard(claim.row, claim.attemptedAt, project.title)
		// Once sent, the new card's own row says where the refund went.
		if (unsent === null) result.heldRefunds.delete(returned.id)
		report(unsent?.reason ?? null)
		await refreshBatch(claim.row.batchId)
	}
	return result
}
