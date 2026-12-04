import "server-only"
import { lockUserCredit, reconcileGrant } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus } from "@/lib/enums"
import { grantCardCapUsd } from "@/lib/grant-card-policy"
import { isWeekOneStarter } from "@/lib/grant-card-preview"
import { readCardGrantSpend } from "@/lib/hcb"
import {
	type LegacyReturn,
	MAKER_RETURN_STATUS,
	type PendingReturn,
	PRE_ACTIVATION_STATUS,
} from "@/lib/hcb-buffer-topups"
import db from "@/lib/prisma8"

/**
 * Coins for a design whose grant card was handed back, or converted to a reimbursement.
 *
 * The maker is paid the part of the cap they did not spend: the cap less everything the grant spent. Spend counts every top-up and any amount above the tier, since the maker spent that money too, but neither raises the cap, so a top-up or an over-tier amount that comes back is not paid as coins.
 *
 * One coin is one dollar, and whole coins only, so a half-dollar left over is not paid.
 */
export function grantReturnCoins(capUsd: number, spentCents: number): number {
	const capCents = Math.round(capUsd * 100)
	return Math.max(0, Math.floor((capCents - spentCents) / 100))
}

export interface GrantReturnCoinsResult {
	/** Total coins written across those designs in this run. */
	coinsWritten: number
	dryRun: boolean
	/** Designs paid or topped up to a new figure. */
	projectsPaid: number
	/** Designs with a returned card that were not paid, with the reason. */
	skipped: { reason: string; themeProjectId: string }[]
}

/**
 * The HCB grant statuses that mean the maker handed the balance back, and so earn coins. A conversion to a reimbursement is
 * requested by someone other than the maker, so it never gets this status and is left out on purpose.
 */
export const PLAIN_RETURN_STATUSES: readonly string[] = [MAKER_RETURN_STATUS]

/**
 * Whether a returned card earns coins. A grant cancelled before activation always does: the site counted it as issued, and
 * nothing was spent, so its whole cap is unspent. Other returns earn coins only once their status is in the plain list.
 */
const isPayableReturn = (hcbStatus: string | null): boolean =>
	hcbStatus === PRE_ACTIVATION_STATUS || (hcbStatus !== null && PLAIN_RETURN_STATUSES.includes(hcbStatus))

interface ReturnedDesignCard {
	hcbCardGrantId: string | null
	hcbStatus: string | null
	id: string
	spentCents: number | null
	themeProjectId: string
	userId: string
}

/**
 * Pay the unspent part of every returned or converted design grant, reconciled to its target so a re-run pays nothing twice.
 *
 * Designs with no tier, no approved grant, or a declined grant are skipped. A declined grant was never taken out of the cap, so there is nothing to pay back. A design whose spend HCB cannot report is also skipped and tried again next run, rather than guessed at.
 */
export async function syncGrantReturnCoins(input: {
	dryRun: boolean
	/** Returned grants issued before cards were tracked, each matched to its project. Paid the same way as a tracked card. */
	legacy?: readonly LegacyReturn[]
	/** A dry run's preview: the cards the buffer sync would mark RETURNED, with the HCB status it would store. Empty on a live run. */
	pending?: readonly PendingReturn[]
}): Promise<GrantReturnCoinsResult> {
	const pendingById = new Map<string, PendingReturn>()
	for (const pending of input.pending ?? []) pendingById.set(pending.id, pending)
	const rows = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN })
		.where(row => row.status.in([HcbGrantCardStatus.RETURNED, HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
		.select("hcbCardGrantId", "hcbStatus", "id", "spentCents", "status", "themeProjectId", "userId")
		.all()
	const cards: ReturnedDesignCard[] = []
	// A live run has already marked its returns, so an unmarked card is not a return yet. A dry run previews the ones it would mark.
	for (const row of rows) {
		const pending = pendingById.get(row.id)
		if (pending) cards.push({ ...row, hcbStatus: pending.hcbStatus, spentCents: pending.spentCents ?? row.spentCents })
		else if (row.status === HcbGrantCardStatus.RETURNED) cards.push(row)
	}

	const byProject = new Map<string, ReturnedDesignCard[]>()
	for (const card of cards) {
		if (!card.themeProjectId) continue
		const list = byProject.get(card.themeProjectId) ?? []
		list.push(card)
		byProject.set(card.themeProjectId, list)
	}
	const projectIds = [...byProject.keys()]
	const projects =
		projectIds.length === 0
			? []
			: await db.orm.public.ThemeProject.where(project => project.id.in(projectIds))
					.select("designStatus", "grantUsd", "id", "starterProjectId", "tier", "title")
					.all()
	const declinedRows =
		projectIds.length === 0
			? []
			: await db.orm.public.PhaseSubmission.where({ fundingDeclined: true, phase: Phase.DESIGN })
					.where(row => row.themeProjectId.in(projectIds))
					.select("themeProjectId")
					.all()
	const declined = new Set(declinedRows.map(row => row.themeProjectId))
	// A cancelled card spent part of the cap before it came back, and the reissue was reduced by that spend. It never
	// has a return of its own, so it is not in `rows`; leaving it out here would pay that spend out a second time.
	const cancelledRows =
		projectIds.length === 0
			? []
			: await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, status: HcbGrantCardStatus.CANCELED })
					.where(row => row.themeProjectId.in(projectIds))
					.select("spentCents", "themeProjectId")
					.all()
	const cancelledSpendByProject = new Map<string, (number | null)[]>()
	for (const row of cancelledRows) {
		if (!row.themeProjectId) continue
		const list = cancelledSpendByProject.get(row.themeProjectId) ?? []
		list.push(row.spentCents)
		cancelledSpendByProject.set(row.themeProjectId, list)
	}

	const result: GrantReturnCoinsResult = { coinsWritten: 0, dryRun: input.dryRun, projectsPaid: 0, skipped: [] }
	for (const project of projects) {
		const group = byProject.get(project.id) ?? []
		const skip = (reason: string): void => {
			result.skipped.push({ reason, themeProjectId: project.id })
		}
		if (project.designStatus !== PhaseStatus.approved) {
			skip("The design is not approved, so nothing is paid")
			continue
		}
		if (declined.has(project.id)) {
			skip("Parts funding was declined, so nothing was taken out of the cap")
			continue
		}
		if (group.some(card => !isPayableReturn(card.hcbStatus))) {
			skip("HCB's status for this grant is not confirmed as a plain return, so it is not paid")
			continue
		}
		const capUsd = grantCardCapUsd(project.grantUsd, project.tier, isWeekOneStarter(project.starterProjectId))
		if (capUsd === null || (project.grantUsd ?? 0) <= 0) {
			skip("No tier or approved grant to cap the coins at")
			continue
		}

		// Read the spend once per card and keep it: after the return HCB no longer shows the balance, so this figure is the only record.
		const spent: number[] = []
		let unknown = false
		for (const card of group) {
			if (card.spentCents !== null) {
				spent.push(card.spentCents)
				continue
			}
			// Cancelled before activation: there was never a card to spend from.
			if (card.hcbStatus === PRE_ACTIVATION_STATUS) {
				spent.push(0)
				continue
			}
			const read = card.hcbCardGrantId ? await readCardGrantSpend(card.hcbCardGrantId) : null
			if (read?.spentCents === null || read?.spentCents === undefined) {
				unknown = true
				break
			}
			spent.push(read.spentCents)
			if (!input.dryRun) await db.orm.public.HcbGrantCard.where({ id: card.id }).update({ spentCents: read.spentCents })
		}
		// A cancelled card's figure is recorded when it is cancelled, and the cap has to see it as well: the reissue it
		// led to already had this spend taken off, so the two together are what the grant spent.
		for (const value of cancelledSpendByProject.get(project.id) ?? []) {
			if (value === null) {
				unknown = true
				break
			}
			spent.push(value)
		}
		if (unknown) {
			skip("HCB could not say what a card for this design has spent yet")
			continue
		}

		const spentCents = spent.reduce((sum, value) => sum + value, 0)
		const target = grantReturnCoins(capUsd, spentCents)
		const userId = group[0]?.userId
		if (userId === undefined) continue
		if (input.dryRun) {
			// A preview has no row to read, so it reports what a live run would pay.
			result.projectsPaid += 1
			result.coinsWritten += target
			continue
		}
		const { entry } = await db.transaction(async tx => {
			await lockUserCredit(tx, userId)
			return reconcileGrant(tx, {
				kind: LedgerKind.GRANT_RETURN_COINS,
				note: `Unspent grant for ${project.title} paid as coins: $${capUsd} cap less $${(spentCents / 100).toFixed(2)} spent`,
				target,
				themeProjectId: project.id,
				userId,
			})
		})
		// Reconciling is convergent: a later run that finds the balance already at its target writes nothing. Reporting the target again would claim coins the run did not pay.
		if (entry) {
			result.projectsPaid += 1
			result.coinsWritten += entry.amount
		}
	}
	await paySyncLegacyReturns(input.legacy ?? [], input.dryRun, result)
	return result
}

/**
 * Pay the returns of grants issued before cards were tracked. Each one is matched to its project by the sync, so the project
 * is checked the same way a tracked design is, and the same rules decide the coins: a maker's own return pays the cap less spend,
 * and anything else is held. Reconciled to the same target, so a re-run pays nothing twice.
 */
async function paySyncLegacyReturns(
	legacy: readonly LegacyReturn[],
	dryRun: boolean,
	result: GrantReturnCoinsResult,
): Promise<void> {
	if (legacy.length === 0) return
	const ids = legacy.map(row => row.themeProjectId)
	const projects = await db.orm.public.ThemeProject.where(project => project.id.in(ids))
		.select("designStatus", "grantUsd", "id", "starterProjectId", "tier", "title", "userId")
		.all()
	const declined = new Set(
		(
			await db.orm.public.PhaseSubmission.where({ fundingDeclined: true, phase: Phase.DESIGN })
				.where(row => row.themeProjectId.in(ids))
				.select("themeProjectId")
				.all()
		).map(row => row.themeProjectId),
	)
	// A design that already has return coins belongs to a grant this pass cannot see the whole of: an earlier card, or a reissue. Its
	// target would be for this grant alone, so reconciling it could take back coins that were paid for another. Left for a person.
	const withReturnCoins = new Set(
		(
			await db.orm.public.LedgerEntry.where({ kind: LedgerKind.GRANT_RETURN_COINS })
				.where(row => row.themeProjectId.in(ids))
				.select("themeProjectId")
				.all()
		).map(row => row.themeProjectId),
	)
	for (const ret of legacy) {
		const project = projects.find(row => row.id === ret.themeProjectId)
		const skip = (reason: string): void => {
			result.skipped.push({ reason, themeProjectId: ret.themeProjectId })
		}
		if (!project) {
			skip("The project for this grant could not be found")
			continue
		}
		if (project.designStatus !== PhaseStatus.approved) {
			skip("The design is not approved, so nothing is paid")
			continue
		}
		if (declined.has(project.id)) {
			skip("Parts funding was declined, so nothing was taken out of the cap")
			continue
		}
		if (!isPayableReturn(ret.hcbStatus)) {
			skip("HCB's status for this grant is not confirmed as a plain return, so it is not paid")
			continue
		}
		const capUsd = grantCardCapUsd(project.grantUsd, project.tier, isWeekOneStarter(project.starterProjectId))
		if (capUsd === null || (project.grantUsd ?? 0) <= 0) {
			skip("No tier or approved grant to cap the coins at")
			continue
		}
		// HCB's amount already includes every top-up, so spend is that less what came back, the same as a tracked card.
		const spentCents = ret.grantAmountCents - ret.returnedCents
		if (spentCents < 0) {
			skip("HCB's totals for this grant do not add up, so it is not paid")
			continue
		}
		if (withReturnCoins.has(project.id)) {
			skip("This design already has return coins on its ledger, so it is left for a person to check")
			continue
		}
		const target = grantReturnCoins(capUsd, spentCents)
		if (dryRun) {
			result.projectsPaid += 1
			result.coinsWritten += target
			continue
		}
		const { entry } = await db.transaction(async tx => {
			await lockUserCredit(tx, project.userId)
			return reconcileGrant(tx, {
				kind: LedgerKind.GRANT_RETURN_COINS,
				note: `Unspent grant for ${project.title} paid as coins: $${capUsd} cap less $${(spentCents / 100).toFixed(2)} spent (issued before cards were tracked)`,
				target,
				themeProjectId: project.id,
				userId: project.userId,
			})
		})
		if (entry) {
			result.projectsPaid += 1
			result.coinsWritten += entry.amount
		}
	}
}
