import "server-only"
import { AuditAction } from "@/lib/audit"
import { appendLedgerEntry, CoinBucket, lockUserCredit, reconcileGrant } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus } from "@/lib/enums"
import { grantReturnCapUsd } from "@/lib/grant-card-policy"
import { readCardGrantSpend } from "@/lib/hcb"
import type { LegacyCopy, PendingReturn } from "@/lib/hcb-buffer-topups"
import { readGrantMovements } from "@/lib/hcb-cancel-spend"
import {
	EMPTY_CANCEL_STATUS,
	HCB_SYSTEM_USER_ID,
	MAKER_RETURN_STATUS,
	PRE_ACTIVATION_STATUS,
} from "@/lib/hcb-disbursements"
import { formatUsd } from "@/lib/money"
import { plural } from "@/lib/numbers"
import db, { type DbOrTx } from "@/lib/prisma8"
import { isRecord } from "@/lib/unknown"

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

/**
 * The entitlement re-decided on the transaction client, after the credit lock.
 *
 * Eligibility decided before the HCB spend reads goes stale in seconds of round trips: an admin un-approving the
 * design in that window clears the tier and grant the outside read capped the coins at, and a mint that never
 * re-reads would pay the full return on a design that is no longer approved – a payment re-approval never claws
 * back, because design reconcile only touches the hours kinds. So the cap and target are recomputed here from the
 * project as it now stands, and `null` – un-approved, declined, or nothing left to cap at – mints nothing.
 */
async function freshReturnTarget(
	tx: DbOrTx,
	themeProjectId: string,
	spentCents: number,
): Promise<{ capUsd: number; target: number } | null> {
	const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.select("designStatus", "grantUsd", "tier")
		.first()
	if (!fresh || fresh.designStatus !== PhaseStatus.approved || (fresh.grantUsd ?? 0) <= 0) return null
	const declined = await tx.orm.public.PhaseSubmission.where({
		fundingDeclined: true,
		phase: Phase.DESIGN,
		themeProjectId,
	})
		.select("id")
		.first()
	if (declined) return null
	const capUsd = grantReturnCapUsd(fresh.grantUsd, fresh.tier)
	if (capUsd === null) return null
	return { capUsd, target: grantReturnCoins(capUsd, spentCents) }
}

/**
 * The projects among these card rows that hold a card which is still issued, setting aside a card this run is about to mark returned.
 *
 * Such a card can still spend against the same cap, so the project's entitlement is not final while one is out.
 */
export function projectsWithIssuedSibling(
	rows: readonly { id: string; themeProjectId: string | null }[],
	pendingIds: ReadonlySet<string>,
): Set<string> {
	const projects = new Set<string>()
	for (const row of rows) {
		if (row.themeProjectId === null || pendingIds.has(row.id)) continue
		projects.add(row.themeProjectId)
	}
	return projects
}

export interface GrantReturnCoinsResult {
	/** Total coins written across those designs in this run. */
	coinsWritten: number
	dryRun: boolean
	/**
	 * Designs whose return coins are above the most their cap allows, with the least each is over. Read-only: the check
	 * reports, it never takes anything back.
	 */
	overpaid: { over: number; paid: number; themeProjectId: string; title: string }[]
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
 * nothing was spent, so its whole cap is unspent. So does one cancelled with nothing left on it, since whatever of the cap it did not spend never came back through the card. Other returns earn coins only once their status is in the plain list.
 */
export const isPayableReturn = (hcbStatus: string | null): boolean =>
	hcbStatus === PRE_ACTIVATION_STATUS
	|| hcbStatus === EMPTY_CANCEL_STATUS
	|| (hcbStatus !== null && PLAIN_RETURN_STATUSES.includes(hcbStatus))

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
	/** Projects owed a refund as a new card, which must not be paid it as coins. */
	held?: ReadonlySet<string>
	/** The refund owed as a new card on each returned card, by card row id. It stays counted as spent, so top-up coins do not pay it too. */
	heldRefunds?: ReadonlyMap<string, number>
	/** Returned grants issued before cards were tracked, each matched to its project. Paid the same way as a tracked card. */
	legacy?: readonly LegacyCopy[]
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
	// A grant issued before cards were tracked used the same cap, so its spend counts against a later tracked card's return.
	const legacyByProject = Map.groupBy(input.legacy ?? [], copy => copy.themeProjectId)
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

	// A sibling card that is still issued can spend against the same cap, so the project's entitlement is not final while one is out.
	// Paying on the returned card alone would be taken back when the sibling's spend lands: a grant cancelled before activation and reissued would pay its whole cap at once, then lose almost all of it when the reissue came back spent.
	const issuedSiblingRows =
		projectIds.length === 0
			? []
			: await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, status: HcbGrantCardStatus.ISSUED })
					.where(card => card.supersededAt.isNull())
					.where(card => card.themeProjectId.in(projectIds))
					.select("id", "themeProjectId")
					.all()
	const issuedSiblingProjects = projectsWithIssuedSibling(issuedSiblingRows, new Set(pendingById.keys()))

	const result: GrantReturnCoinsResult = {
		coinsWritten: 0,
		dryRun: input.dryRun,
		overpaid: [],
		projectsPaid: 0,
		skipped: [],
	}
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
		if (input.held?.has(project.id)) {
			skip("A refund on this design is owed as a new card, so it is not paid as coins")
			continue
		}
		if (issuedSiblingProjects.has(project.id)) {
			skip("Another card for this design is still issued, so its spend is not known yet")
			continue
		}
		// A return HCB does not confirm as a plain return is not skipped: its spend is still known, so the design is
		// reconciled one way, down. An earlier overpayment is taken back, but nothing new is paid out.
		const unconfirmedReturn = group.some(card => !isPayableReturn(card.hcbStatus))
		const capUsd = grantReturnCapUsd(project.grantUsd, project.tier)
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
			if (!card.hcbCardGrantId || read?.spentCents === null || read?.spentCents === undefined) {
				unknown = true
				break
			}
			const spentCents = read.spentCents + (await readGrantMovements(card.hcbCardGrantId)).paidOutCents
			spent.push(spentCents)
			if (!input.dryRun) await db.orm.public.HcbGrantCard.where({ id: card.id }).updateFirst({ spentCents })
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
		const legacySpent = legacySpentCents(legacyByProject.get(project.id) ?? [])
		if (legacySpent === null) {
			skip(
				"An older grant for this design is still held on HCB, or its totals do not add up, so its spend is not known",
			)
			continue
		}
		spent.push(legacySpent)
		if (unknown) {
			skip("HCB could not say what a card for this design has spent yet")
			continue
		}

		const spentCents = spent.reduce((sum, value) => sum + value, 0)
		const target = grantReturnCoins(capUsd, spentCents)
		const userId = group[0]?.userId
		if (userId === undefined) continue
		if (input.dryRun) {
			// A preview has no row to read, so it reports what a live run would pay. An unconfirmed return only ever pays
			// down, so the preview reads the current total to report just the take-back.
			if (unconfirmedReturn) {
				const paidRows = await db.orm.public.LedgerEntry.where({
					kind: LedgerKind.GRANT_RETURN_COINS,
					themeProjectId: project.id,
				})
					.select("amount")
					.all()
				const current = paidRows.reduce((sum, row) => sum + row.amount, 0)
				if (target < current) {
					result.projectsPaid += 1
					result.coinsWritten += target - current
				}
				continue
			}
			result.projectsPaid += 1
			result.coinsWritten += target
			continue
		}
		const { entry } = await db.transaction(async tx => {
			await lockUserCredit(tx, userId)
			const fresh = await freshReturnTarget(tx, project.id, spentCents)
			if (!fresh) return { entry: null }
			// A sibling issued since the outside read can still spend against the same cap.
			const sibling = await tx.orm.public.HcbGrantCard.where({
				phase: Phase.DESIGN,
				status: HcbGrantCardStatus.ISSUED,
				themeProjectId: project.id,
			})
				.where(card => card.supersededAt.isNull())
				.select("id")
				.first()
			if (sibling) return { entry: null }
			return reconcileGrant(tx, {
				kind: LedgerKind.GRANT_RETURN_COINS,
				note: unconfirmedReturn
					? `Return coins for ${project.title} set to ${fresh.target}: ${formatUsd(fresh.capUsd)} cap less ${formatUsd(spentCents / 100)} spent (HCB's status is not a plain return, so only the excess is taken back)`
					: `Unspent grant for ${project.title} paid as coins: ${formatUsd(fresh.capUsd)} cap less ${formatUsd(spentCents / 100)} spent`,
				takeBackOnly: unconfirmedReturn,
				target: fresh.target,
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
	// A design with a tracked return was settled above, on its spend across every grant.
	const legacyOnly = (input.legacy ?? []).filter(copy => !byProject.has(copy.themeProjectId))
	await paySyncLegacyReturns(legacyOnly, input.dryRun, result)
	await refundReturnedTopUps(cards, input.heldRefunds ?? new Map<string, number>(), input.dryRun, result)

	// A design paid more than its cap allows is coins minted twice: one card paid while another still spent against the
	// same cap, or a return that never reconciled down. Only reported. The figure is the least it is over, because an
	// unread spend counts as nothing here.
	const returnRows =
		projectIds.length === 0
			? []
			: await db.orm.public.LedgerEntry.where({ kind: LedgerKind.GRANT_RETURN_COINS })
					.where(row => row.themeProjectId.in(projectIds))
					.select("amount", "themeProjectId")
					.all()
	const paidByProject = new Map<string, number>()
	for (const row of returnRows) {
		if (!row.themeProjectId) continue
		paidByProject.set(row.themeProjectId, (paidByProject.get(row.themeProjectId) ?? 0) + row.amount)
	}
	const spendByProject = new Map<string, number>()
	for (const card of [...cards, ...cancelledRows]) {
		if (!card.themeProjectId) continue
		spendByProject.set(card.themeProjectId, (spendByProject.get(card.themeProjectId) ?? 0) + (card.spentCents ?? 0))
	}
	for (const id of projectIds)
		spendByProject.set(id, (spendByProject.get(id) ?? 0) + (legacySpentCents(legacyByProject.get(id) ?? []) ?? 0))
	for (const project of projects) {
		const paid = paidByProject.get(project.id) ?? 0
		const capUsd = grantReturnCapUsd(project.grantUsd, project.tier)
		if (paid === 0 || capUsd === null) continue
		const most = grantReturnCoins(capUsd, spendByProject.get(project.id) ?? 0)
		if (paid > most) result.overpaid.push({ over: paid - most, paid, themeProjectId: project.id, title: project.title })
	}
	return result
}

/** What a design's grants from before cards were tracked spent between them: HCB's amounts, which include every top-up, less what came back. Null while HCB still holds one, or when its totals do not add up. */
function legacySpentCents(copies: readonly LegacyCopy[]): number | null {
	let spentCents = 0
	for (const { grantAmountCents, returnedCents } of copies) {
		if (returnedCents === null || returnedCents > grantAmountCents) return null
		spentCents += grantAmountCents - returnedCents
	}
	return spentCents
}

/** Written on every ledger row the legacy pass makes, so a row it wrote can be told from one another path wrote. */
export const LEGACY_NOTE_MARK = "issued before cards were tracked"

/**
 * Pay the returns of grants issued before cards were tracked, per project. A project's grants are every HCB copy that matches
 * one of its CSV export rows, so a project issued twice (a second upload) is paid once, on its total spend across both copies.
 *
 * A project is paid only when every copy is back on HCB and at least one came back as a maker's own return. A copy that was
 * cancelled by an admin is accounted for by its spend and its return, and a copy HCB cannot be read for is held. Its target is
 * the cap less total spend, reconciled to the ledger in either direction, so a second run changes nothing and a project whose
 * spend has been counted wrongly before is corrected. A project with return coins from any other path is left for a person.
 */
async function paySyncLegacyReturns(
	legacy: readonly LegacyCopy[],
	dryRun: boolean,
	result: GrantReturnCoinsResult,
): Promise<void> {
	if (legacy.length === 0) return
	const byProject = new Map<string, LegacyCopy[]>()
	for (const copy of legacy) {
		const list = byProject.get(copy.themeProjectId) ?? []
		list.push(copy)
		byProject.set(copy.themeProjectId, list)
	}
	const ids = [...byProject.keys()]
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
	const ledgerRows = await db.orm.public.LedgerEntry.where({ kind: LedgerKind.GRANT_RETURN_COINS })
		.where(row => row.themeProjectId.in(ids))
		.select("amount", "note", "themeProjectId")
		.all()
	const ledgerTotal = new Map<string, number>()
	const foreignRows = new Set<string>()
	for (const row of ledgerRows) {
		if (!row.themeProjectId) continue
		ledgerTotal.set(row.themeProjectId, (ledgerTotal.get(row.themeProjectId) ?? 0) + row.amount)
		if (!(row.note ?? "").includes(LEGACY_NOTE_MARK)) foreignRows.add(row.themeProjectId)
	}
	for (const [themeProjectId, copies] of byProject) {
		const project = projects.find(row => row.id === themeProjectId)
		const skip = (reason: string): void => {
			result.skipped.push({ reason, themeProjectId })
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
		if (copies.some(copy => copy.returnedCents === null)) {
			skip("A grant for this design is still held on HCB, so its total spend is not known yet")
			continue
		}
		if (!copies.some(copy => isPayableReturn(copy.hcbStatus))) {
			skip("No grant for this design was returned by its maker, so nothing is paid")
			continue
		}
		// A copy that is not a maker's return must have been sent back by a person. HCB's system account also sends conversions to
		// reimbursement, so a copy it sent back is held rather than counted.
		if (
			copies.some(
				copy =>
					!isPayableReturn(copy.hcbStatus)
					&& (copy.returnSenderId === null || copy.returnSenderId === HCB_SYSTEM_USER_ID),
			)
		) {
			skip(
				"A grant for this design was sent back by HCB's system account, which is also how conversions are sent, so it is held",
			)
			continue
		}
		const capUsd = grantReturnCapUsd(project.grantUsd, project.tier)
		if (capUsd === null || (project.grantUsd ?? 0) <= 0) {
			skip("No tier or approved grant to cap the coins at")
			continue
		}
		if (foreignRows.has(project.id)) {
			skip("This design has return coins from another path, so it is left for a person to check")
			continue
		}
		const spentCents = legacySpentCents(copies)
		if (spentCents === null) {
			skip("HCB's totals for this design do not add up, so it is not paid")
			continue
		}
		const target = grantReturnCoins(capUsd, spentCents)
		const current = ledgerTotal.get(project.id) ?? 0
		const delta = target - current
		if (delta === 0) continue
		if (dryRun) {
			result.projectsPaid += 1
			result.coinsWritten += delta
			continue
		}
		const copiesText = plural(copies.length, "grant")
		const { entry } = await db.transaction(async tx => {
			await lockUserCredit(tx, project.userId)
			const fresh = await freshReturnTarget(tx, project.id, spentCents)
			if (!fresh) return { entry: null }
			return reconcileGrant(tx, {
				kind: LedgerKind.GRANT_RETURN_COINS,
				note: `Return coins for ${project.title} set to ${fresh.target}: ${formatUsd(fresh.capUsd)} cap less ${formatUsd(spentCents / 100)} spent across ${copiesText} (${LEGACY_NOTE_MARK})`,
				target: fresh.target,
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

/** Starts the note on every ledger row giving back top-up coins, which is how a later run knows what was already given back. */
export const TOP_UP_RETURN_NOTE = "Unspent grant card top-up returned"

/**
 * The top-up coins a returned card gives back: one for each whole dollar left on it, up to what the maker paid for its top-ups.
 *
 * Coins are only ever charged for money past the tier limit and its buffer, so a top-up inside those charged nothing and gives nothing back.
 */
export function topUpReturnCoins(chargedCoins: number, grantedCents: number, spentCents: number): number {
	return Math.max(0, Math.min(chargedCoins, Math.floor((grantedCents - spentCents) / 100)))
}

/** One card's top-ups: the coins its maker paid for them, and what HCB had put on the card in all after the last, withdrawals included. */
export interface TopUpCharge {
	chargedCoins: number
	grantedCents: number
}

/** The top-ups recorded on these projects' cards, by card row id. */
export async function topUpChargesByCard(projectIds: readonly string[]): Promise<Map<string, TopUpCharge>> {
	const charges = new Map<string, TopUpCharge>()
	if (projectIds.length === 0) return charges
	const topUps = await db.orm.public.AuditLog.where({ action: AuditAction.ADMIN_TOP_UP_GRANT_CARD })
		.where(row => row.targetId.in([...projectIds]))
		.select("metadata")
		.all()
	for (const { metadata } of topUps) {
		if (!isRecord(metadata) || typeof metadata.cardId !== "string") continue
		if (typeof metadata.chargedCoins !== "number" || typeof metadata.grantedAfterCents !== "number") continue
		const charge = charges.get(metadata.cardId)
		// HCB's amount is less what was paid out of the grant, which counts as spent, so it goes back on.
		const paidOut = typeof metadata.paidOutCents === "number" ? metadata.paidOutCents : 0
		charges.set(metadata.cardId, {
			chargedCoins: (charge?.chargedCoins ?? 0) + metadata.chargedCoins,
			grantedCents: Math.max(charge?.grantedCents ?? 0, metadata.grantedAfterCents + paidOut),
		})
	}
	return charges
}

/** The card a returned card's refund was sent on. */
export interface ReissuedCard {
	amountCents: number
	hcbStatus: string | null
	id: string
	spentCents: number | null
	status: HcbGrantCardStatus
}

/**
 * What a returned card has spent once its refund is followed: a refund lowers the card's own spend, but one that went back to the maker as a new card is still with them. A new card returned in turn counts only what it spent.
 */
export function spentWithReissues(
	card: { id: string; spentCents: number },
	reissues: ReadonlyMap<string, ReissuedCard>,
	heldRefunds: ReadonlyMap<string, number>,
): number {
	const own = card.spentCents + (heldRefunds.get(card.id) ?? 0)
	const next = reissues.get(card.id)
	if (!next) return own
	if (next.status !== HcbGrantCardStatus.RETURNED || !isPayableReturn(next.hcbStatus) || next.spentCents === null)
		return own + next.amountCents
	return own + spentWithReissues({ id: next.id, spentCents: next.spentCents }, reissues, heldRefunds)
}

/** The cards refunds on these projects were sent on, by the returned card's row id. An attempt HCB never confirmed is left out: its refund is still held. */
async function reissuesByReturnedCard(projectIds: readonly string[]): Promise<Map<string, ReissuedCard>> {
	const rows = await db.orm.public.HcbGrantCard.where(row => row.themeProjectId.in([...projectIds]))
		.where(row => row.reissueOfId.isNotNull())
		.where(row => row.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.RETURNED, HcbGrantCardStatus.CANCELED]))
		.select("amountCents", "hcbStatus", "id", "reissueOfId", "spentCents", "status")
		.all()
	const reissues = new Map<string, ReissuedCard>()
	for (const row of rows) if (row.reissueOfId !== null) reissues.set(row.reissueOfId, row)
	return reissues
}

/**
 * Write top-up coins back into the pots that paid for them, never more than a project's top-ups still have outstanding, and return how many went back.
 *
 * `rows` is every `PARTS_TOP_UP` ledger row of the project, read under the maker's credit lock.
 */
async function payBackTopUpCoins(
	tx: DbOrTx,
	rows: readonly { amount: number; bucket: CoinBucket }[],
	coins: number,
	entry: { createdById?: string; note: string; themeProjectId: string; userId: string },
): Promise<number> {
	let remaining = coins
	// A top-up takes spendable coins first, so the unspent end of it is what came out of banked.
	for (const bucket of [CoinBucket.BANKED, CoinBucket.SPENDABLE]) {
		const paid = -rows.filter(row => row.bucket === bucket).reduce((sum, row) => sum + row.amount, 0)
		const amount = Math.min(Math.max(paid, 0), remaining)
		if (amount === 0) continue
		await appendLedgerEntry(tx, { ...entry, amount, bucket, kind: LedgerKind.PARTS_TOP_UP })
		remaining -= amount
	}
	return coins - remaining
}

/**
 * Give back the unspent coins a maker paid to top up a card staff are cancelling, by the same rule as a card its maker returns.
 *
 * Runs in the cancel's transaction, after the maker's credit lock, and only for the cancel that settled the card, so it pays once. Its note is not `TOP_UP_RETURN_NOTE`: the hourly run nets those against returned cards only, and would take this off what another card is owed.
 */
export async function returnCancelledTopUpCoins(
	tx: DbOrTx,
	card: { actorId: string; id: string; spentCents: number; themeProjectId: string; userId: string },
): Promise<number> {
	const { themeProjectId, userId } = card
	const charge = (await topUpChargesByCard([themeProjectId])).get(card.id)
	const coins = charge ? topUpReturnCoins(charge.chargedCoins, charge.grantedCents, card.spentCents) : 0
	if (coins === 0) return 0
	const rows = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
		.select("amount", "bucket")
		.all()
	return payBackTopUpCoins(tx, rows, coins, {
		createdById: card.actorId,
		note: "Unspent top-up coins returned: the grant card was cancelled",
		themeProjectId,
		userId,
	})
}

const isTopUpReturn = (note: string | null): boolean => note?.startsWith(TOP_UP_RETURN_NOTE) ?? false

/**
 * Give back the coins makers paid to top up cards they have since returned.
 *
 * Kept apart from the return coins above: those are the organisation's money, while these were the maker's own, so no state of the design holds them back.
 */
async function refundReturnedTopUps(
	returned: readonly ReturnedDesignCard[],
	heldRefunds: ReadonlyMap<string, number>,
	dryRun: boolean,
	result: GrantReturnCoinsResult,
): Promise<void> {
	const cards = returned.filter(card => isPayableReturn(card.hcbStatus))
	const ids = [...new Set(cards.map(card => card.themeProjectId))]
	if (ids.length === 0) return
	const charges = await topUpChargesByCard(ids)
	if (charges.size === 0) return
	const reissues = await reissuesByReturnedCard(ids)
	// Read again: the pass above may have just recorded what a card spent.
	const spends = await db.orm.public.HcbGrantCard.where(row => row.id.in(cards.map(card => card.id)))
		.select("id", "spentCents")
		.all()
	const spendById = new Map(spends.map(row => [row.id, row.spentCents]))

	const owed = new Map<string, { coins: number; userId: string }>()
	for (const card of cards) {
		const spentCents =
			card.spentCents ?? spendById.get(card.id) ?? (card.hcbStatus === PRE_ACTIVATION_STATUS ? 0 : null)
		if (spentCents === null) continue
		const charge = charges.get(card.id)
		if (!charge) continue
		const kept = spentWithReissues({ id: card.id, spentCents }, reissues, heldRefunds)
		const coins = topUpReturnCoins(charge.chargedCoins, charge.grantedCents, kept)
		if (coins === 0) continue
		owed.set(card.themeProjectId, {
			coins: (owed.get(card.themeProjectId)?.coins ?? 0) + coins,
			userId: card.userId,
		})
	}

	for (const [themeProjectId, { coins, userId }] of owed) {
		const written = await db.transaction(async tx => {
			await lockUserCredit(tx, userId)
			const rows = await tx.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
				.select("amount", "bucket", "note")
				.all()
			const remaining = coins - rows.filter(row => isTopUpReturn(row.note)).reduce((sum, row) => sum + row.amount, 0)
			if (remaining <= 0) return 0
			if (dryRun) return remaining
			return payBackTopUpCoins(tx, rows, remaining, {
				note: `${TOP_UP_RETURN_NOTE} with the card`,
				themeProjectId,
				userId,
			})
		})
		if (written === 0) continue
		result.projectsPaid += 1
		result.coinsWritten += written
	}
}

/** Whether top-up coins already given back on a project cover this refund, so that a card would pay it a second time. */
export async function refundPaidAsTopUpCoins(
	themeProjectId: string,
	returned: { id: string; spentCents: number | null },
	refundCents: number,
): Promise<boolean> {
	const paid = (
		await db.orm.public.LedgerEntry.where({ kind: LedgerKind.PARTS_TOP_UP, themeProjectId })
			.select("amount", "note")
			.all()
	)
		.filter(row => isTopUpReturn(row.note))
		.reduce((sum, row) => sum + row.amount, 0)
	if (paid <= 0) return false
	const charges = await topUpChargesByCard([themeProjectId])
	const reissues = await reissuesByReturnedCard([themeProjectId])
	const heldRefunds = new Map([[returned.id, refundCents]])
	const cards = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.RETURNED, themeProjectId })
		.select("id", "spentCents")
		.all()
	let owed = 0
	for (const card of cards) {
		const charge = charges.get(card.id)
		if (!charge) continue
		const spentCents = (card.id === returned.id ? returned.spentCents : null) ?? card.spentCents ?? 0
		const kept = spentWithReissues({ id: card.id, spentCents }, reissues, heldRefunds)
		owed += topUpReturnCoins(charge.chargedCoins, charge.grantedCents, kept)
	}
	return paid > owed
}
