import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { sleep } from "@/lib/concurrency"
import { getTierOrThrow, isTierId } from "@/lib/config/tiers"
import {
	appendLedgerEntry,
	type Balances,
	getBalances,
	lockUserCredit,
	type PotAmount,
	splitDebit,
} from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind, type Phase } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { chooseProjectCard, earlierCardSpendCents, grantCardTopUpCharge } from "@/lib/grant-card-topup-policy"
import { isIdentityVerified } from "@/lib/hca-profile"
import { isHcbRefusal, readCardGrantOwnership, readCardGrantSpend, topUpCardGrant, verifiesGrantOwner } from "@/lib/hcb"
import { readGrantMovements } from "@/lib/hcb-cancel-spend"
import { PRE_ACTIVATION_STATUS } from "@/lib/hcb-disbursements"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"
import { withCardTopUpLock } from "@/lib/locks"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { assertNoOpenTopUp, closeTopUp, openTopUp, type TopUpAttempt } from "@/lib/open-top-up"
import { assertNotOwn } from "@/lib/own-work"
import db, { type DbOrTx } from "@/lib/prisma8"
import { sameEmail } from "@/lib/shop-grant-card-topup-policy"

/**
 * An admin topping up one maker's grant card by hand, from the Grant cards page.
 *
 * The send path is the shop prize-card sweep's, shrunk to one card: read HCB fresh, check the owner HCB names is still the maker the card was issued to, send, and read back on any failure before deciding what landed.
 * What is new is the price: a top-up within the tier grant plus its $3 margin, less what the project's earlier cards spent, is the org's money, and past that the excess is charged to the maker in coins at a dollar a coin (see `grant-card-topup-policy`).
 * Coins are taken before anything is sent, so a maker who cannot cover the excess is refused while refusing is still free.
 * A top-up HCB definitely did not land is refunded to the pots it came from; one whose outcome cannot be read back stays charged and is audited as unknown, because un-charging a maker for money that did land would pay them twice.
 *
 * The coin taking, the send and its read back are shared with the prize-card top-up (`prize-card-topup`), so both price and send the same way.
 */

export interface GrantCardTopUpPreview {
	amountCents: number
	chargedCoins: number
	/** What the project's cancelled and returned cards spent, which uses up the free limit too. */
	earlierSpentCents: number
	excessCents: number
	freeLimitCents: number
	grantedAfterCents: number
	grantedCents: number
	limitCents: number
	/** What withdrawals paid out of this card for parts, which uses up the free limit too. */
	paidOutCents: number
	/** The maker's whole coin balance, which is what the charge is taken from. */
	spendableCoins: number
	tier: number
}

export interface GrantCardTopUpOutcome extends GrantCardTopUpPreview {
	transactionId: string | null
}

interface TopUpPlan extends GrantCardTopUpPreview {
	cardEmail: string
	cardId: string
	grantHashid: string
	makerId: string
	ownerVerified: boolean
	projectId: string
}

interface Admin {
	email: string | null
	id: string
}

/** The coins one top-up takes from its maker, and what its ledger rows and refund say they were for. */
export interface CoinCharge {
	coins: number
	makerId: string
	/** The ledger note for the coins taken. */
	note: string
	/** The project a design card's top-up is for. Null for a prize card: its ledger rows stay unlinked, because the ledger allows one such row per order and kind. */
	projectId: string | null
	/** The ledger note for the coins given back when HCB definitely did not land the top-up. */
	refundNote: string
	/** The message a maker who cannot cover the coins is refused with, given their balance. */
	shortfall(balance: number): string
}

/** Load the card and its project, then read HCB fresh: what the grant holds now, and whether HCB still names the maker as its owner. */
async function loadTopUpPlan(id: string, amountCents: number): Promise<TopUpPlan> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (row.status !== HcbGrantCardStatus.ISSUED)
		throw new HttpError("CONFLICT", "Only an issued grant can be topped up. Check HCB for an ambiguous one first")
	if (!row.hcbCardGrantId) throw new HttpError("CONFLICT", "This grant has no HCB id to top up")

	const project = await db.orm.public.ThemeProject.whereUnique({ id: row.themeProjectId })
		.select("deletedAt", "requestedTier", "tier", "userId")
		.first()
	if (!project || project.deletedAt) throw new HttpError("NOT_FOUND", "This grant's project no longer exists")
	// The same checks every other payout makes: a card issued before a ban or a fraud flag must not be sent more.
	const maker = await db.orm.public.User.whereUnique({ id: project.userId })
		.select("bannedAt", "fraudFlagged", "suspendedUntil")
		.first()
	const block = maker ? payoutBlockReason(maker) : "Account not found"
	if (block) throw new HttpError("CONFLICT", `${block}, so nothing was sent`)
	if (!(await isIdentityVerified(project.userId)))
		throw new HttpError("CONFLICT", "The maker's identity is not verified, so nothing was sent")
	const tierId = [project.tier, project.requestedTier].find(isTierId)
	if (tierId === undefined)
		throw new HttpError("CONFLICT", "This project has no tier on file, so there is no tier limit to top up within")
	const tier = getTierOrThrow(tierId)

	await assertNoOpenTopUp(row.id)

	const grantHashid = bareGrantId(row.hcbCardGrantId)
	const ownerVerified = verifiesGrantOwner()
	if (ownerVerified) {
		let addresseeEmail: string | null
		try {
			;({ addresseeEmail } = await readCardGrantOwnership(fullGrantId(grantHashid)))
		} catch (err) {
			throw new HttpError("CONFLICT", `HCB could not name the owner before paying: ${messageOf(err)}`)
		}
		if (addresseeEmail === null || !sameEmail(addresseeEmail, row.email))
			throw new HttpError("CONFLICT", "HCB does not name this grant's maker as its owner, so nothing was sent")
	}

	let grantedCents: number | null
	try {
		grantedCents = (await readCardGrantSpend(fullGrantId(grantHashid))).amountCents
	} catch (err) {
		throw new HttpError("CONFLICT", `HCB could not say what this grant holds, so nothing was sent: ${messageOf(err)}`)
	}
	if (grantedCents === null)
		throw new HttpError("CONFLICT", "HCB could not say what this grant holds, so nothing was sent")

	const earlierSpentCents = await readEarlierSpend(row)
	// Already gone from the amount HCB shows, but the maker had it, so it still uses up the limit.
	const { paidOutCents } = await readGrantMovements(grantHashid)
	const balances = await getBalances(db, project.userId)
	return {
		amountCents,
		cardEmail: row.email,
		cardId: row.id,
		earlierSpentCents,
		grantHashid,
		makerId: project.userId,
		ownerVerified,
		paidOutCents,
		projectId: row.themeProjectId,
		spendableCoins: balances.total,
		tier: tier.id,
		...grantCardTopUpCharge({
			amountCents,
			earlierSpentCents: earlierSpentCents + paidOutCents,
			grantedCents,
			tierGrantUsd: tier.grantUsd,
		}),
		grantedCents,
	}
}

/** What the project's other cards spent before they were cancelled or returned. Refuses when one has no recorded spend, since the top-up could not be priced. */
async function readEarlierSpend(card: { id: string; phase: Phase; themeProjectId: string }): Promise<number> {
	const earlier = await db.orm.public.HcbGrantCard.where({ phase: card.phase, themeProjectId: card.themeProjectId })
		.where(other => other.status.in([HcbGrantCardStatus.CANCELED, HcbGrantCardStatus.RETURNED]))
		.where(other => other.id.neq(card.id))
		.select("hcbStatus", "spentCents")
		.all()
	const spentCents = earlierCardSpendCents(
		// Cancelled before activation: there was never a card to spend from.
		earlier.map(other => other.spentCents ?? (other.hcbStatus === PRE_ACTIVATION_STATUS ? 0 : null)),
	)
	if (spentCents === null)
		throw new HttpError(
			"CONFLICT",
			"An earlier card for this project has no recorded spend yet, so the top-up cannot be priced and nothing was sent. The hourly HCB sync records a returned card's spend",
		)
	return spentCents
}

/**
 * The issued card a top-up on a project applies to, for a caller that names the project rather than the card.
 *
 * The card is read from the project's own grants, so a caller never needs a card id that an admin would have to look up. A project with several issued cards needs `named` set to one of them.
 */
export async function issuedCardForProject(projectId: string, named: string | undefined): Promise<string> {
	const cards = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED, themeProjectId: projectId })
		.select("id")
		.all()
	const choice = chooseProjectCard(
		cards.map(card => card.id),
		named,
	)
	if ("id" in choice) return choice.id
	if (choice.reason === "none") throw new HttpError("NOT_FOUND", "This project has no issued grant card to top up")
	if (choice.reason === "unknown")
		throw new HttpError("NOT_FOUND", "That card is not an issued grant card of this project")
	throw new HttpError(
		"CONFLICT",
		`This project has ${choice.ids.length} issued grant cards (${choice.ids.join(", ")}), so name one with cardId`,
	)
}

/** The parts of a plan a caller outside this module may see: the money and the charge, never the card's owner or the maker's id. */
function toPreview(plan: TopUpPlan): GrantCardTopUpPreview {
	return {
		amountCents: plan.amountCents,
		chargedCoins: plan.chargedCoins,
		earlierSpentCents: plan.earlierSpentCents,
		excessCents: plan.excessCents,
		freeLimitCents: plan.freeLimitCents,
		grantedAfterCents: plan.grantedAfterCents,
		grantedCents: plan.grantedCents,
		limitCents: plan.limitCents,
		paidOutCents: plan.paidOutCents,
		spendableCoins: plan.spendableCoins,
		tier: plan.tier,
	}
}

/** What a top-up would cost, read fresh from HCB. Nothing is written and no money moves. */
export async function previewGrantCardTopUp(id: string, amountCents: number): Promise<GrantCardTopUpPreview> {
	return toPreview(await loadTopUpPlan(id, amountCents))
}

/**
 * Take the charge's coins from the maker, spendable pot first then banked, exactly as a shop purchase does. Returns what each pot paid, which is what a refund gives back.
 *
 * The attempt is recorded as open in the same transaction, a free one too, so a request cut off after this blocks the card instead of being sent twice.
 */
export function debitCoins(charge: CoinCharge, admin: Admin, attempt: TopUpAttempt): Promise<PotAmount[]> {
	return db.transaction(async tx => {
		if (charge.coins === 0) {
			await openTopUp(tx, attempt, charge, [], admin.id)
			return []
		}
		await lockUserCredit(tx, charge.makerId)
		const balances: Balances = await getBalances(tx, charge.makerId)
		if (balances.total < charge.coins) throw new HttpError("INSUFFICIENT_CREDIT", charge.shortfall(balances.total))
		const { parts, short } = splitDebit(balances, charge.coins)
		if (short > 0) throw new HttpError("INSUFFICIENT_CREDIT", `The maker is ${short} coins short of this top-up's cost`)
		for (const { amount, bucket } of parts)
			await appendLedgerEntry(tx, {
				amount: -amount,
				bucket,
				createdById: admin.id,
				kind: LedgerKind.PARTS_TOP_UP,
				note: charge.note,
				themeProjectId: charge.projectId,
				userId: charge.makerId,
			})
		await openTopUp(tx, attempt, charge, parts, admin.id)
		return parts
	})
}

/** Give a failed top-up's coins back to the pots they came from, so each pot is made whole rather than the total merely agreeing. */
export async function giveCoinsBack(
	tx: DbOrTx,
	charge: Pick<CoinCharge, "makerId" | "projectId" | "refundNote">,
	admin: Admin,
	debited: readonly PotAmount[],
): Promise<void> {
	if (debited.length === 0) return
	await lockUserCredit(tx, charge.makerId)
	for (const { amount, bucket } of debited)
		await appendLedgerEntry(tx, {
			amount,
			bucket,
			createdById: admin.id,
			kind: LedgerKind.PARTS_TOP_UP,
			note: charge.refundNote,
			themeProjectId: charge.projectId,
			userId: charge.makerId,
		})
}

/** Close a top-up HCB definitely did not land, with its coins given back. */
export async function refundCoins(
	charge: CoinCharge,
	admin: Admin,
	debited: readonly PotAmount[],
	cardId: string,
): Promise<void> {
	await db.transaction(async tx => {
		await giveCoinsBack(tx, charge, admin, debited)
		await closeTopUp(tx, cardId)
	})
}

/** How one top-up sent to HCB ended. `landed` is null when HCB could not say, and the coins then stay taken until someone checks the grant on HCB. */
export type GrantCardTopUpSend =
	| { error: null; landed: true; note: string | null; transactionId: string | null }
	| { error: string; landed: false }
	| { error: string; landed: null; note: string }

/** How long to wait before each read back of a lost response. HCB can finish a top-up after the request has timed out, so one early read is not enough. */
const READ_BACK_DELAYS_MS = [0, 2000, 3000, 5000]

/**
 * Send one top-up to HCB and say what landed. Shared by the design and prize top-ups.
 *
 * A 4xx is HCB refusing it. Any other failure is read back over about ten seconds: a grant at or past `grantedAfterCents` landed, one still at `grantedCents` on the last read did not, and any other answer is unknown.
 */
export async function sendGrantCardTopUp(
	input: {
		amountCents: number
		cardEmail: string
		grantHashid: string
		grantedAfterCents: number
		grantedCents: number
	},
	pause: (ms: number) => Promise<void> = sleep,
): Promise<GrantCardTopUpSend> {
	try {
		const answered = await topUpCardGrant(fullGrantId(input.grantHashid), input.amountCents)
		const ownerChanged = answered.ownerEmail !== null && !sameEmail(answered.ownerEmail, input.cardEmail)
		return {
			error: null,
			landed: true,
			note: ownerChanged ? "HCB now reports a different owner for this grant. Check it on HCB" : null,
			transactionId: answered.transactionId,
		}
	} catch (err) {
		const notLanded = {
			error: `${messageOf(err)}. No top-up landed and the maker's coins were refunded, so it is safe to retry`,
			landed: false,
		} as const
		if (isHcbRefusal(err)) return notLanded
		let afterAmount: number | null = null
		for (const delay of READ_BACK_DELAYS_MS) {
			await pause(delay)
			const after = await readCardGrantSpend(fullGrantId(input.grantHashid)).catch(() => null)
			afterAmount = after?.amountCents ?? null
			if (afterAmount !== null && afterAmount >= input.grantedAfterCents)
				return { error: null, landed: true, note: "Landed although HCB's response was lost", transactionId: null }
		}
		if (afterAmount === input.grantedCents) return notLanded
		return {
			error: `${messageOf(err)}. HCB could not confirm whether the top-up landed, and the maker's coins stay subtracted until someone checks the grant on HCB`,
			landed: null,
			note: "HCB could not confirm whether this top-up landed. Check the grant on HCB before retrying",
		}
	}
}

/** The charge a design card's top-up takes: the excess past its tier limit. */
function designCharge(plan: TopUpPlan): CoinCharge {
	const usd = formatUsd(plan.amountCents / 100)
	return {
		coins: plan.chargedCoins,
		makerId: plan.makerId,
		note: `Grant card top-up of ${usd} past the Tier ${plan.tier} limit`,
		projectId: plan.projectId,
		refundNote: `Refund: the grant card top-up of ${usd} did not land on HCB`,
		shortfall: balance =>
			`This top-up puts ${formatUsd(plan.excessCents / 100)} past the tier limit, which is ${plan.chargedCoins} coins, and the maker has ${balance}. Top up less, or not at all`,
	}
}

/** The top-up as it is recorded: open while it is being sent, then as its audit row. */
const attemptOf = (plan: TopUpPlan): TopUpAttempt => ({
	amountCents: plan.amountCents,
	audit: {
		action: AuditAction.ADMIN_TOP_UP_GRANT_CARD,
		metadata: {
			amountCents: plan.amountCents,
			cardId: plan.cardId,
			chargedCoins: plan.chargedCoins,
			earlierSpentCents: plan.earlierSpentCents,
			excessCents: plan.excessCents,
			grantedAfterCents: plan.grantedAfterCents,
			grantedBeforeCents: plan.grantedCents,
			grantId: plan.grantHashid,
			limitCents: plan.limitCents,
			note: null,
			ownerVerified: plan.ownerVerified,
			paidOutCents: plan.paidOutCents,
			tier: plan.tier,
			transactionId: null,
		},
		targetId: plan.projectId,
		targetType: "ThemeProject",
	},
	cardId: plan.cardId,
	fromCents: plan.grantedCents,
})

/** Write the audit row for a top-up that landed, or for one whose landing could not be read back, and close it. Runs in its own transaction, after HCB has answered. */
export async function recordTopUp(
	{ audit, cardId }: TopUpAttempt,
	admin: Admin,
	outcome: { landed?: boolean; note: string | null; transactionId: string | null },
): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await logAuditTx(tx, {
			...audit,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: { ...audit.metadata, ...outcome },
			userAgent,
		})
		await closeTopUp(tx, cardId)
	})
}

/**
 * Top one issued grant card up by `amountCents`, charging the maker coins for whatever lands past its tier limit plus $3.
 *
 * The charge is planned from a fresh read of HCB, taken before sending, and refunded only when the read-back after a failure shows the grant unchanged.
 */
export function topUpGrantCard(id: string, amountCents: number, admin: Admin): Promise<GrantCardTopUpOutcome> {
	return withCardTopUpLock(id, () => sendTopUp(id, amountCents, admin))
}

async function sendTopUp(id: string, amountCents: number, admin: Admin): Promise<GrantCardTopUpOutcome> {
	const plan = await loadTopUpPlan(id, amountCents)
	assertNotOwn(plan.makerId, admin.id, "You cannot top up your own grant card")
	const attempt = attemptOf(plan)
	const debited = await debitCoins(designCharge(plan), admin, attempt)

	const sent = await sendGrantCardTopUp({
		amountCents,
		cardEmail: plan.cardEmail,
		grantedAfterCents: plan.grantedAfterCents,
		grantedCents: plan.grantedCents,
		grantHashid: plan.grantHashid,
	})
	if (!sent.landed) {
		if (sent.landed === false) {
			await refundCoins(designCharge(plan), admin, debited, plan.cardId)
			throw new HttpError("INTERNAL", sent.error)
		}
		await recordTopUp(attempt, admin, { note: sent.note, transactionId: null })
		throw new HttpError("CONFLICT", sent.error)
	}

	await recordTopUp(attempt, admin, { note: sent.note, transactionId: sent.transactionId })
	return { ...toPreview(plan), transactionId: sent.transactionId }
}
