import "server-only"
import { AuditAction, logAuditTx, requestInfo } from "@/lib/audit"
import { getTierOrThrow, isTierId } from "@/lib/config/tiers"
import { appendLedgerEntry, type Balances, CoinBucket, getBalances, lockUserCredit } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { chooseProjectCard, grantCardTopUpCharge } from "@/lib/grant-card-topup-policy"
import { readCardGrantOwnership, readCardGrantSpend, topUpCardGrant, verifiesGrantOwner } from "@/lib/hcb"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"
import { formatUsd } from "@/lib/money"
import db from "@/lib/prisma8"
import { sameEmail } from "@/lib/shop-grant-card-topup-policy"

/**
 * An admin topping up one maker's grant card by hand, from the Grant cards page.
 *
 * The send path is the shop prize-card sweep's, shrunk to one card: read HCB fresh, check the owner HCB names is still the maker the card was issued to, send, and read back on any failure before deciding what landed.
 * What is new is the price: a top-up within the tier grant plus its $3 margin is the org's money, and past that the excess is charged to the maker in coins at a dollar a coin (see `grant-card-topup-policy`).
 * Coins are taken before anything is sent, so a maker who cannot cover the excess is refused while refusing is still free.
 * A top-up HCB definitely did not land is refunded to the pots it came from; one whose outcome cannot be read back stays charged and is audited as unknown, because un-charging a maker for money that did land would pay them twice.
 */

export interface GrantCardTopUpPreview {
	amountCents: number
	chargedCoins: number
	excessCents: number
	freeLimitCents: number
	grantedAfterCents: number
	grantedCents: number
	limitCents: number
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

/** Load the card and its project, then read HCB fresh: what the grant holds now, and whether HCB still names the maker as its owner. */
async function loadTopUpPlan(id: string, amountCents: number): Promise<TopUpPlan> {
	const row = await db.orm.public.HcbGrantCard.whereUnique({ id }).first()
	if (!row) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (row.status !== HcbGrantCardStatus.ISSUED)
		throw new HttpError("CONFLICT", "Only an issued grant can be topped up. Check HCB for an ambiguous one first")
	if (!row.hcbCardGrantId) throw new HttpError("CONFLICT", "This grant has no HCB id to top up")

	const project = await db.orm.public.ThemeProject.whereUnique({ id: row.themeProjectId })
		.select("requestedTier", "tier", "userId")
		.first()
	if (!project) throw new HttpError("NOT_FOUND", "This grant's project no longer exists")
	const tierId = [project.tier, project.requestedTier].find(isTierId)
	if (tierId === undefined)
		throw new HttpError("CONFLICT", "This project has no tier on file, so there is no tier limit to top up within")
	const tier = getTierOrThrow(tierId)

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

	const balances = await getBalances(db, project.userId)
	return {
		amountCents,
		cardEmail: row.email,
		cardId: row.id,
		grantHashid,
		makerId: project.userId,
		ownerVerified,
		projectId: row.themeProjectId,
		spendableCoins: balances.total,
		tier: tier.id,
		...grantCardTopUpCharge({ amountCents, grantedCents, tierGrantUsd: tier.grantUsd }),
		grantedCents,
	}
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
		excessCents: plan.excessCents,
		freeLimitCents: plan.freeLimitCents,
		grantedAfterCents: plan.grantedAfterCents,
		grantedCents: plan.grantedCents,
		limitCents: plan.limitCents,
		spendableCoins: plan.spendableCoins,
		tier: plan.tier,
	}
}

/** What a top-up would cost, read fresh from HCB. Nothing is written and no money moves. */
export async function previewGrantCardTopUp(id: string, amountCents: number): Promise<GrantCardTopUpPreview> {
	return toPreview(await loadTopUpPlan(id, amountCents))
}

/** Take the excess from the maker's coins, spendable pot first then banked, exactly as a shop purchase does. Returns what each pot paid, which is what a refund gives back. */
function debitCoins(plan: TopUpPlan, admin: Admin): Promise<{ bucket: CoinBucket; amount: number }[]> {
	if (plan.chargedCoins === 0) return Promise.resolve([])
	return db.transaction(async tx => {
		await lockUserCredit(tx, plan.makerId)
		const balances: Balances = await getBalances(tx, plan.makerId)
		if (balances.total < plan.chargedCoins)
			throw new HttpError(
				"INSUFFICIENT_CREDIT",
				`This top-up puts ${formatUsd(plan.excessCents / 100)} past the tier limit, which is ${plan.chargedCoins} coins, and the maker has ${balances.total}. Top up less, or not at all`,
			)
		const debited: { bucket: CoinBucket; amount: number }[] = []
		let remaining = plan.chargedCoins
		for (const bucket of [CoinBucket.SPENDABLE, CoinBucket.BANKED]) {
			if (remaining <= 0) break
			const available = bucket === CoinBucket.SPENDABLE ? balances.spendable : balances.banked
			const amount = Math.min(Math.max(available, 0), remaining)
			if (amount <= 0) continue
			await appendLedgerEntry(tx, {
				amount: -amount,
				bucket,
				createdById: admin.id,
				kind: LedgerKind.PARTS_TOP_UP,
				note: `Grant card top-up of ${formatUsd(plan.amountCents / 100)} past the Tier ${plan.tier} limit`,
				themeProjectId: plan.projectId,
				userId: plan.makerId,
			})
			debited.push({ amount, bucket })
			remaining -= amount
		}
		if (remaining > 0)
			throw new HttpError("INSUFFICIENT_CREDIT", `The maker is ${remaining} coins short of this top-up's excess`)
		return debited
	})
}

/** Give a failed top-up's coins back to the pots they came from, so each pot is made whole rather than the total merely agreeing. */
async function refundCoins(
	plan: TopUpPlan,
	admin: Admin,
	debited: { bucket: CoinBucket; amount: number }[],
): Promise<void> {
	if (debited.length === 0) return
	await db.transaction(async tx => {
		await lockUserCredit(tx, plan.makerId)
		for (const { amount, bucket } of debited)
			await appendLedgerEntry(tx, {
				amount,
				bucket,
				createdById: admin.id,
				kind: LedgerKind.PARTS_TOP_UP,
				note: `Refund: the grant card top-up of ${formatUsd(plan.amountCents / 100)} did not land on HCB`,
				themeProjectId: plan.projectId,
				userId: plan.makerId,
			})
	})
}

/** The audit row for a top-up that landed, or for one whose landing could not be read back. Written with its own transaction, after HCB has answered. */
async function recordTopUp(
	plan: TopUpPlan,
	admin: Admin,
	transactionId: string | null,
	note: string | null,
): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	await db.transaction(tx =>
		logAuditTx(tx, {
			action: AuditAction.ADMIN_TOP_UP_GRANT_CARD,
			actorEmail: admin.email,
			actorId: admin.id,
			ip,
			metadata: {
				amountCents: plan.amountCents,
				cardId: plan.cardId,
				chargedCoins: plan.chargedCoins,
				excessCents: plan.excessCents,
				grantedAfterCents: plan.grantedAfterCents,
				grantedBeforeCents: plan.grantedCents,
				grantId: plan.grantHashid,
				limitCents: plan.limitCents,
				note,
				ownerVerified: plan.ownerVerified,
				tier: plan.tier,
				transactionId,
			},
			targetId: plan.projectId,
			targetType: "ThemeProject",
			userAgent,
		}),
	)
}

/**
 * Top one issued grant card up by `amountCents`, charging the maker coins for whatever lands past its tier limit plus $3.
 *
 * The charge is planned from a fresh read of HCB, taken before sending, and refunded only when the read-back after a failure shows the grant unchanged.
 */
export async function topUpGrantCard(id: string, amountCents: number, admin: Admin): Promise<GrantCardTopUpOutcome> {
	const plan = await loadTopUpPlan(id, amountCents)
	const debited = await debitCoins(plan, admin)

	const sent: { transactionId: string | null } = { transactionId: null }
	let note: string | null = null
	try {
		const answered = await topUpCardGrant(fullGrantId(plan.grantHashid), amountCents)
		sent.transactionId = answered.transactionId
		if (answered.ownerEmail !== null && !sameEmail(answered.ownerEmail, plan.cardEmail))
			note = "HCB now reports a different owner for this grant. Check it on HCB"
	} catch (err) {
		// A refusal or a lost response: either way HCB is read back before any coin moves back or is reported as spent.
		const after = await readCardGrantSpend(fullGrantId(plan.grantHashid)).catch(() => null)
		const afterAmount = after?.amountCents ?? null
		if (afterAmount !== null && afterAmount >= plan.grantedAfterCents) note = "Landed although HCB's response was lost"
		else if (afterAmount === plan.grantedCents) {
			await refundCoins(plan, admin, debited)
			throw new HttpError(
				"INTERNAL",
				`${messageOf(err)}. No top-up landed and the maker's coins were refunded, so it is safe to retry`,
			)
		} else {
			await recordTopUp(
				plan,
				admin,
				null,
				"HCB could not confirm whether this top-up landed. Check the grant on HCB before retrying",
			)
			throw new HttpError(
				"CONFLICT",
				`${messageOf(err)}. HCB could not confirm whether the top-up landed, and the maker's coins stay subtracted until someone checks the grant on HCB`,
			)
		}
	}

	await recordTopUp(plan, admin, sent.transactionId, note)
	return { ...toPreview(plan), transactionId: sent.transactionId }
}
