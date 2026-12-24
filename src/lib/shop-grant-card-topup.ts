import "server-only"
import { AuditAction, logAudit, logAuditTx, requestInfo } from "@/lib/audit"
import { HcbGrantCardStatus } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { merchantIdsEqual } from "@/lib/grant-card-policy"
import { ABANDONED_CARD_ATTEMPT_MS } from "@/lib/grant-card-state"
import { isIdentityVerified } from "@/lib/hca-profile"
import {
	type CardGrantOwnership,
	isHcbConfigured,
	isHcbRefusal,
	listOrganizationCardGrants,
	readCardGrantOwnership,
	readCardGrantSpend,
	readOrganizationBalanceCents,
	topUpCardGrant,
	updateCardGrantMerchantLock,
	verifiesGrantOwner,
} from "@/lib/hcb"
import { readGrantMovements } from "@/lib/hcb-cancel-spend"
import { bareGrantId, fullGrantId } from "@/lib/hcb-grant-url"
import { lockKey, withCardTopUpLock } from "@/lib/locks"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { loadPrizeTopUps } from "@/lib/prize-top-up-coins"
import { coinPaidCents } from "@/lib/prize-top-up-coins-policy"
import { SHOP_LOCK_UPDATE_RUN_CAP, SHOP_TOP_UP_RUN_CAP } from "@/lib/shop-grant-card-topup-limits"
import {
	buyerOwnerVerdict,
	lockUpdateDue,
	sameEmail,
	shopCardTargetCents,
	shopTopUpSkipReason,
	topUpShortfallCents,
} from "@/lib/shop-grant-card-topup-policy"
import { formatDbTimestamp } from "@/lib/time"

/**
 * Top prize cards up to the coins their orders spent.
 *
 * A prize card issued before one-time cards was sized at the item's cost to us, but the buyer paid coins, and a coin is a dollar. Each such live card is topped up by the difference, `target − what HCB has granted`, so a top-up never reduces a card and never pays money the card already holds. The granted figure is HCB's own `amount_cents`, which already includes any top-up made by hand on HCB, so nothing is paid twice. One-time cards are sized at their coins up front, so this sweep never reaches them.
 *
 * Money moves only in `runShopGrantCardTopUps` with `dryRun: false`. The plan is the same code either way, so a dry run shows exactly what a live run would send.
 */

export interface ShopTopUpItem {
	/** The top-up to send, in cents: the target less what HCB had granted. */
	amountCents: number
	cardEmail: string
	cardId: string
	/** What HCB had granted the card when the plan was made. */
	grantedCents: number
	/** The HCB grant id without its `cdg_` prefix, which is how the top-up endpoint is addressed. */
	grantHashid: string
	orderId: string
	/** What the card should hold: the coins the order spent and any the buyer paid to top it up, in cents. */
	targetCents: number
}

export interface ShopTopUpSkip {
	cardId: string
	orderId: string
	reason: string
}

/** A card whose HCB merchant lock should be replaced with its item's current list. */
export interface ShopLockUpdate {
	cardId: string
	/** The lock HCB holds now. */
	fromLock: string[]
	grantHashid: string
	orderId: string
	/** The item's current allowlist, which the card should carry. */
	toLock: string[]
}

export interface ShopLockOutcome {
	applied: boolean
	cardId: string
	error: string | null
	orderId: string
}

/** An attempt with no recorded outcome. It blocks its card until a read back, or a person, settles it. */
export interface ShopStuckTopUp {
	amountCents: number
	cardId: string
	createdAt: string
	/** What HCB had granted before the attempt. */
	fromCents: number
	grantHashid: string
	/** What HCB grants the card now, or null when it did not say. */
	hcbGrantedCents: number | null
	id: string
}

export interface ShopTopUpPlan {
	balanceCents: number
	items: ShopTopUpItem[]
	/** Cards whose lock is replaced before any top-up is planned. */
	lockUpdates: ShopLockUpdate[]
	skipped: ShopTopUpSkip[]
	/** Attempts with no outcome, waiting for a read back or a person. */
	stuck: ShopStuckTopUp[]
	totalCents: number
}

export interface ShopTopUpOutcome {
	amountCents: number
	cardId: string
	error: string | null
	orderId: string
	sent: boolean
	transactionId: string | null
}

export interface ShopTopUpResult {
	/** Items beyond the run cap, which the next run picks up. */
	deferred: number
	dryRun: boolean
	lockOutcomes: ShopLockOutcome[]
	outcomes: ShopTopUpOutcome[]
	plan: ShopTopUpPlan
}

interface Actor {
	email: string | null
	id: string
}

/** Every attempt still in flight: no outcome recorded. Each one blocks its card until it is settled, by a read back or by a person. */
function inFlightTopUps() {
	return db.orm.public.HcbShopGrantTopUp.where(row => row.sentAt.isNull())
		.where(row => row.error.isNull())
		.select("amountCents", "createdAt", "fromCents", "grantHashid", "id", "shopGrantCardId")
		.all()
}

/**
 * What each live prize card should get, and why the rest are left out.
 *
 * Reads HCB once for the whole organisation, then the database for the cards, their orders, the items' current allowlists and the buyers. It is a read: nothing is written and no money moves.
 */
async function planShopGrantCardTopUps(): Promise<ShopTopUpPlan> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		throw new HttpError("INTERNAL", "HCB's card grant list could not be read, so nothing was planned")
	const balanceCents = await readOrganizationBalanceCents()
	const grants = new Map(list.rows.map(grant => [bareGrantId(grant.id), grant] as const))

	const cards = await db.orm.public.HcbShopGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
		.where(card => card.hcbCardGrantId.isNotNull())
		.select("email", "hcbCardGrantId", "id", "merchantLockReleased", "shopOrderId")
		.all()
	const orderIds = [...new Set(cards.map(card => card.shopOrderId))]
	const orders =
		orderIds.length === 0
			? []
			: await db.orm.public.ShopOrder.where(order => order.id.in(orderIds))
					.select("id", "shopItemId", "status", "totalCredits", "userId")
					.all()
	const orderById = new Map(orders.map(order => [order.id, order] as const))
	const itemIds = [...new Set(orders.map(order => order.shopItemId))]
	const items =
		itemIds.length === 0
			? []
			: await db.orm.public.ShopItem.where(item => item.id.in(itemIds))
					.select("grantCardMerchantIds", "id")
					.all()
	const itemById = new Map(items.map(item => [item.id, item] as const))
	const userIds = [...new Set(orders.map(order => order.userId))]
	const users =
		userIds.length === 0
			? []
			: await db.orm.public.User.where(user => user.id.in(userIds))
					.select("bannedAt", "fraudFlagged", "id", "suspendedUntil")
					.all()
	const userById = new Map(users.map(user => [user.id, user] as const))
	const inFlightRows = await inFlightTopUps()
	const inFlight = new Set(inFlightRows.map(row => row.shopGrantCardId))
	const interruptedRows = await db.orm.public.GrantCardOpenTopUp.select("cardId").all()
	const interrupted = new Set(interruptedRows.map(row => row.cardId))
	const topUps = await loadPrizeTopUps(db, orderIds)

	const verified = new Map<string, boolean>()
	const verifiedFor = async (userId: string): Promise<boolean> => {
		const known = verified.get(userId)
		if (known !== undefined) return known
		const answer = await isIdentityVerified(userId)
		verified.set(userId, answer)
		return answer
	}

	const planned: ShopTopUpItem[] = []
	const skipped: ShopTopUpSkip[] = []
	const lockUpdates: ShopLockUpdate[] = []
	for (const card of cards) {
		const order = orderById.get(card.shopOrderId)
		const item = order ? itemById.get(order.shopItemId) : undefined
		const user = order ? userById.get(order.userId) : undefined
		const grantHashid = bareGrantId(card.hcbCardGrantId ?? "")
		const grant = grants.get(grantHashid)
		const leaveOut = (why: string): void => {
			skipped.push({ cardId: card.id, orderId: card.shopOrderId, reason: why })
		}
		if (!order || !item || !user) {
			leaveOut("The order, its item or its buyer no longer exists")
			continue
		}
		if (!grant) {
			leaveOut("HCB has no grant for this card")
			continue
		}
		// A lock that differs from the item is replaced first; the card is then planned again on the next pass, so it is left out of this one.
		if (
			lockUpdateDue({
				cardEmail: card.email,
				cardStatus: HcbGrantCardStatus.ISSUED,
				grantEmail: grant.email,
				grantStatus: grant.status,
				hcbMerchantLock: grant.merchantLock,
				itemMerchantIds: item.grantCardMerchantIds,
				merchantLockReleased: card.merchantLockReleased,
			})
		)
			lockUpdates.push({
				cardId: card.id,
				fromLock: [...(grant.merchantLock ?? [])],
				grantHashid,
				orderId: card.shopOrderId,
				toLock: [...item.grantCardMerchantIds],
			})
		if (inFlight.has(card.id)) {
			leaveOut("A top-up for this card is already in progress")
			continue
		}
		if (interrupted.has(card.id)) {
			leaveOut("A top-up by hand was started and its outcome is not recorded")
			continue
		}
		// Money the buyer paid extra coins for sits on top of what the order is owed, so it must not count towards it.
		const orderCents = shopCardTargetCents(order.totalCredits)
		const targetCents = orderCents === null ? null : orderCents + coinPaidCents(topUps.get(card.id) ?? [])
		const reason = shopTopUpSkipReason({
			cardEmail: card.email,
			cardStatus: HcbGrantCardStatus.ISSUED,
			grantEmail: grant.email,
			grantedCents: grant.amountCents,
			grantStatus: grant.status,
			hcbMerchantLock: grant.merchantLock,
			itemMerchantIds: item.grantCardMerchantIds,
			merchantLockReleased: card.merchantLockReleased,
			orderStatus: order.status,
			payoutBlock: payoutBlockReason(user),
			targetCents,
			verified: await verifiedFor(order.userId),
		})
		if (reason || targetCents === null) {
			leaveOut(reason ?? "The order has no coin amount")
			continue
		}
		// A withdrawal lowers the amount HCB shows, so the card would look underpaid and be sent the same money again.
		const movements = await readGrantMovements(grantHashid).catch(() => null)
		if (!movements || movements.withdrawn) {
			leaveOut(
				movements
					? "Money has been withdrawn from this card on HCB, so what it is owed is for a person to check"
					: "HCB could not say whether money was withdrawn from this card",
			)
			continue
		}
		planned.push({
			amountCents: topUpShortfallCents(targetCents, grant.amountCents),
			cardEmail: card.email,
			cardId: card.id,
			grantedCents: grant.amountCents,
			grantHashid,
			orderId: card.shopOrderId,
			targetCents,
		})
	}

	planned.sort((a, b) => a.cardId.localeCompare(b.cardId))
	lockUpdates.sort((a, b) => a.cardId.localeCompare(b.cardId))
	const totalCents = planned.reduce((sum, item) => sum + item.amountCents, 0)
	const stuck: ShopStuckTopUp[] = inFlightRows.map(row => ({
		amountCents: row.amountCents,
		cardId: row.shopGrantCardId,
		createdAt: row.createdAt,
		fromCents: row.fromCents,
		grantHashid: row.grantHashid,
		hcbGrantedCents: grants.get(row.grantHashid)?.amountCents ?? null,
		id: row.id,
	}))
	return { balanceCents, items: planned, lockUpdates, skipped, stuck, totalCents }
}

/**
 * Settle top-ups whose request stopped before the outcome was recorded.
 *
 * An attempt older than the abandoned window with no outcome is read back from HCB. If HCB holds the top-up, it is recorded as sent. If HCB shows the grant unchanged, nothing landed and the row is marked failed, so the next run may retry it. Anything else is left in flight for a person to check.
 */
async function settleAbandonedTopUps(): Promise<void> {
	const cutoff = formatDbTimestamp(new Date(Date.now() - ABANDONED_CARD_ATTEMPT_MS))
	const stale = await db.orm.public.HcbShopGrantTopUp.where(row => row.sentAt.isNull())
		.where(row => row.error.isNull())
		.where(row => row.createdAt.lt(cutoff))
		.all()
	for (const row of stale) {
		const read = await readCardGrantSpend(fullGrantId(row.grantHashid)).catch(() => null)
		if (!read || read.amountCents === null) continue
		if (read.amountCents >= row.fromCents + row.amountCents) {
			// The transaction id was never recorded, so the audit row says so rather than inventing one.
			await db.orm.public.HcbShopGrantTopUp.where({ id: row.id }).updateFirst({ sentAt: formatDbTimestamp(new Date()) })
			await logAudit({
				action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
				metadata: {
					cardId: row.shopGrantCardId,
					grantId: row.grantHashid,
					note: "Found on HCB after the attempt stopped. Its transaction id was not recorded",
					reconciled: true,
				},
				targetId: row.id,
				targetType: "HcbShopGrantTopUp",
			})
			continue
		}
		if (read.amountCents === row.fromCents)
			await db.orm.public.HcbShopGrantTopUp.where({ id: row.id }).updateFirst({
				error: "The top-up did not land on HCB. It is safe to retry",
			})

		// Any other amount means HCB changed the grant some other way. Leave the row in flight for a person.
	}
}

/** Claim one card for a top-up. A second claim for the same card fails on the in-flight index. */
async function claimTopUp(item: ShopTopUpItem, actor: Actor | null): Promise<string | null> {
	try {
		const row = await db.transaction(async tx => {
			await lockKey(tx, `shop-grant-topup:${item.cardId}`)
			return tx.orm.public.HcbShopGrantTopUp.create({
				amountCents: item.amountCents,
				// Written here rather than by the column's default, which follows the database's timezone: `settleAbandonedTopUps` compares it to a UTC time, and a local one could make a new attempt look old enough to send again.
				createdAt: formatDbTimestamp(new Date()),
				createdById: actor?.id ?? null,
				fromCents: item.grantedCents,
				grantHashid: item.grantHashid,
				shopGrantCardId: item.cardId,
				targetCents: item.targetCents,
			})
		})
		return row.id
	} catch (err) {
		if (isUniqueViolation(err)) return null
		throw err
	}
}

/** Record an attempt's error, but only while it has no outcome, so a row HCB has answered for is never reported as failed. */
async function failTopUp(rowId: string, error: string): Promise<void> {
	await db.orm.public.HcbShopGrantTopUp.where({ id: rowId })
		.where(row => row.sentAt.isNull())
		.updateFirst({ error })
}

/**
 * Send one top-up, and record what happened.
 *
 * Before any money moves, HCB is read again: the granted amount must still be the one planned, and the owner must still be the buyer, by HCB's account id where one is stored and by the email the grant is addressed to. A lost response is read back the same way, so a top-up that landed is recorded as sent. One HCB does not show yet stays in flight until `settleAbandonedTopUps` reads it again, and only a refusal is marked failed at once.
 */
async function sendOneTopUp(item: ShopTopUpItem, rowId: string, actor: Actor | null): Promise<ShopTopUpOutcome> {
	const outcome = (error: string | null, sent: boolean, transactionId: string | null = null): ShopTopUpOutcome => ({
		amountCents: item.amountCents,
		cardId: item.cardId,
		error,
		orderId: item.orderId,
		sent,
		transactionId,
	})

	let fresh: Awaited<ReturnType<typeof readCardGrantSpend>>
	try {
		fresh = await readCardGrantSpend(fullGrantId(item.grantHashid))
	} catch (err) {
		const error = `HCB could not be read before paying: ${messageOf(err)}`
		await failTopUp(rowId, error)
		return outcome(error, false)
	}
	if (fresh.amountCents !== item.grantedCents) {
		const error = "HCB's granted amount changed since the plan was made. Plan again before topping up"
		await failTopUp(rowId, error)
		return outcome(error, false)
	}

	const stored = await db.orm.public.HcbShopGrantCard.where({ id: item.cardId }).select("hcbOwnerId").firstOrThrow()
	let expectedOwnerId = stored.hcbOwnerId
	// The documented escape hatch (hcb.ts): a deployment whose HCB token cannot render owner emails would otherwise refuse every top-up. Skipping the check is recorded in the audit trail by markSent.
	const ownerVerified = verifiesGrantOwner()
	if (ownerVerified) {
		let ownership: CardGrantOwnership
		try {
			ownership = await readCardGrantOwnership(fullGrantId(item.grantHashid))
		} catch (err) {
			const error = `HCB could not name the owner before paying: ${messageOf(err)}`
			await failTopUp(rowId, error)
			return outcome(error, false)
		}
		const verdict = buyerOwnerVerdict({
			addresseeEmail: ownership.addresseeEmail,
			buyerEmail: item.cardEmail,
			ownerId: ownership.ownerId,
			storedOwnerId: stored.hcbOwnerId,
		})
		if (!verdict.ok) {
			await failTopUp(rowId, verdict.reason)
			return outcome(verdict.reason, false)
		}
		if (verdict.recordOwnerId !== null) {
			await db.orm.public.HcbShopGrantCard.where({ id: item.cardId }).updateFirst({ hcbOwnerId: verdict.recordOwnerId })
			expectedOwnerId = verdict.recordOwnerId
		}
	}

	let answered: { ownerEmail: string | null; ownerId: string | null; transactionId: string | null }
	try {
		answered = await topUpCardGrant(fullGrantId(item.grantHashid), item.amountCents)
	} catch (err) {
		if (isHcbRefusal(err)) {
			const error = `${messageOf(err)}. No top-up landed, so it is safe to retry`
			await failTopUp(rowId, error)
			return outcome(error, false)
		}
		const after = await readCardGrantSpend(fullGrantId(item.grantHashid)).catch(() => null)
		if (!after || after.amountCents === null)
			// Unknown outcome. The row stays in flight, so no retry happens until someone has checked HCB.
			return outcome(`${messageOf(err)}. HCB could not be read afterwards, so check the grant before retrying`, false)

		if (after.amountCents >= item.grantedCents + item.amountCents) {
			await markSent(item, rowId, null, actor, "Landed although HCB's response was lost", ownerVerified)
			return outcome(null, true, null)
		}
		// HCB can still finish a top-up it was slow to answer. The row stays in flight, so nothing is sent again until a later run has settled it.
		return outcome(`${messageOf(err)}. HCB does not show the top-up yet, so a later run checks it again`, false)
	}

	const ownerChanged =
		(answered.ownerEmail !== null && !sameEmail(answered.ownerEmail, item.cardEmail))
		|| (expectedOwnerId !== null && answered.ownerId !== null && answered.ownerId !== expectedOwnerId)
	const note = ownerChanged ? "HCB now reports a different owner for this grant. Check it on HCB" : null
	await markSent(item, rowId, answered.transactionId, actor, note, ownerVerified)
	return outcome(note, true, answered.transactionId)
}

/**
 * Claim one card and send its top-up, holding the lock a top-up by hand and a cancel take, so none of them runs against a grant another is changing.
 */
async function claimAndSend(item: ShopTopUpItem, actor: Actor | null): Promise<ShopTopUpOutcome> {
	const busy: ShopTopUpOutcome = {
		amountCents: item.amountCents,
		cardId: item.cardId,
		error: "A top-up for this card is already in progress",
		orderId: item.orderId,
		sent: false,
		transactionId: null,
	}
	try {
		return await withCardTopUpLock(item.cardId, async () => {
			const rowId = await claimTopUp(item, actor)
			return rowId === null ? busy : sendOneTopUp(item, rowId, actor)
		})
	} catch (err) {
		// The lock refuses rather than waits, and one busy card must not stop the rest of the run.
		if (err instanceof HttpError && err.code === "CONFLICT") return busy
		throw err
	}
}

/** Record a sent top-up and its audit row in one transaction, so a sent top-up always has its trail. */
async function markSent(
	item: ShopTopUpItem,
	rowId: string,
	transactionId: string | null,
	actor: Actor | null,
	note: string | null,
	ownerVerified: boolean,
): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await tx.orm.public.HcbShopGrantTopUp.where({ id: rowId }).updateFirst({
			sentAt: formatDbTimestamp(new Date()),
			transactionId,
		})
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
			actorEmail: actor?.email ?? null,
			actorId: actor?.id ?? null,
			ip,
			metadata: {
				amountCents: item.amountCents,
				cardId: item.cardId,
				fromCents: item.grantedCents,
				grantId: item.grantHashid,
				note,
				orderId: item.orderId,
				// False when HCB_VERIFY_GRANT_OWNER=false skipped the owner check: the trail records that nobody checked.
				ownerVerified,
				scheduled: actor === null,
				targetCents: item.targetCents,
				transactionId,
			},
			targetId: item.orderId,
			targetType: "ShopOrder",
			userAgent,
		})
	})
}

/** Record a card's new lock, and the audit row for it, in one transaction. */
async function recordLockApplied(update: ShopLockUpdate, actor: Actor | null): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	await db.transaction(async tx => {
		await tx.orm.public.HcbShopGrantCard.where({ id: update.cardId }).updateFirst({
			grantCardMerchantIds: update.toLock,
		})
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_UPDATE_GRANT_CARD_LOCK,
			actorEmail: actor?.email ?? null,
			actorId: actor?.id ?? null,
			ip,
			metadata: {
				cardId: update.cardId,
				fromLock: update.fromLock,
				grantId: update.grantHashid,
				orderId: update.orderId,
				scheduled: actor === null,
				toLock: update.toLock,
			},
			targetId: update.orderId,
			targetType: "ShopOrder",
			userAgent,
		})
	})
}

/**
 * Replace one card's HCB lock with its item's current list.
 *
 * Setting the list outright is idempotent, so a refusal or a lost response is simply tried again on the next run. The lock HCB answers with is compared to the list asked for, and the card's record only changes once they match.
 */
async function applyLockUpdate(update: ShopLockUpdate, actor: Actor | null): Promise<ShopLockOutcome> {
	const outcome = (applied: boolean, error: string | null): ShopLockOutcome => ({
		applied,
		cardId: update.cardId,
		error,
		orderId: update.orderId,
	})
	// One retry covers a lost response: the lock may already have changed, and setting it again answers with the same list.
	let answered: Awaited<ReturnType<typeof updateCardGrantMerchantLock>> | null = null
	let failure = ""
	for (let attempt = 0; attempt < 2 && answered === null; attempt++)
		try {
			answered = await updateCardGrantMerchantLock(fullGrantId(update.grantHashid), update.toLock)
		} catch (err) {
			failure = messageOf(err)
		}

	if (answered === null) return outcome(false, `${failure}. The lock is set again on the next run`)
	if (answered.merchantLock === null || !merchantIdsEqual(answered.merchantLock, update.toLock))
		return outcome(false, "HCB answered without the new lock, so the card was not updated")
	// HCB has changed the lock, so the batch carries on whatever happens to the record. A record that cannot be written is logged in full, so the change can be traced by hand.
	try {
		await recordLockApplied(update, actor)
	} catch (err) {
		console.error(
			`[shop-grant-card-topup] lock changed on HCB but not recorded ${JSON.stringify({ ...update, error: messageOf(err) })}`,
		)
		return outcome(true, "HCB changed the lock, but the record could not be written. See the app log")
	}
	return outcome(true, null)
}

/**
 * Plan the top-ups and, unless this is a dry run, update locks and send up to the run cap.
 *
 * A live run first replaces any card lock that differs from its item's list, then plans again so each top-up is judged on the lock HCB now holds. It refuses before sending anything when the capped batch is more than HCB holds, and it re-checks the balance as it goes. A card with nothing to add is never reduced, and every reason a card was left out comes back in the plan.
 */
export async function runShopGrantCardTopUps(input: {
	actor: Actor | null
	dryRun: boolean
	/** How many lock updates this run makes, at most the cap. Zero makes none. */
	lockLimit?: number
	/** How many top-ups this run sends, at most the cap. Zero sends none. */
	topUpLimit?: number
}): Promise<ShopTopUpResult> {
	if (input.dryRun) {
		const plan = await planShopGrantCardTopUps()
		return {
			deferred: Math.max(0, plan.items.length - SHOP_TOP_UP_RUN_CAP),
			dryRun: true,
			lockOutcomes: [],
			outcomes: [],
			plan,
		}
	}
	await settleAbandonedTopUps()
	const firstPlan = await planShopGrantCardTopUps()
	const lockOutcomes: ShopLockOutcome[] = []
	for (const update of firstPlan.lockUpdates.slice(0, input.lockLimit ?? SHOP_LOCK_UPDATE_RUN_CAP))
		lockOutcomes.push(await applyLockUpdate(update, input.actor))
	const plan = lockOutcomes.some(o => o.applied) ? await planShopGrantCardTopUps() : firstPlan

	const batch = plan.items.slice(0, input.topUpLimit ?? SHOP_TOP_UP_RUN_CAP)
	const batchCents = batch.reduce((sum, item) => sum + item.amountCents, 0)
	if (batchCents > plan.balanceCents)
		throw new HttpError(
			"CONFLICT",
			`HCB holds ${formatUsd(plan.balanceCents / 100)}, less than the ${formatUsd(batchCents / 100)} to top up. Nothing was sent`,
		)

	const outcomes: ShopTopUpOutcome[] = []
	let remaining = plan.balanceCents
	for (const item of batch) {
		if (item.amountCents > remaining) {
			outcomes.push({
				amountCents: item.amountCents,
				cardId: item.cardId,
				error: "HCB no longer holds enough for this top-up",
				orderId: item.orderId,
				sent: false,
				transactionId: null,
			})
			continue
		}
		const outcome = await claimAndSend(item, input.actor)
		if (outcome.sent) remaining -= item.amountCents
		outcomes.push(outcome)
	}

	// Every run that changes anything says so in the app log too, since a scheduled run's output is not kept anywhere else.
	await logAudit({
		action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
		actorEmail: input.actor?.email ?? null,
		actorId: input.actor?.id ?? null,
		metadata: {
			deferred: plan.items.length - batch.length,
			locksApplied: lockOutcomes.filter(o => o.applied).length,
			locksDeferred: firstPlan.lockUpdates.length - lockOutcomes.length,
			sent: outcomes.filter(o => o.sent).length,
			skipped: plan.skipped.length,
			summary: true,
		},
		targetType: "ShopGrantCardTopUpRun",
	})

	return {
		deferred: plan.items.length - batch.length,
		dryRun: false,
		lockOutcomes,
		outcomes,
		plan,
	}
}

/**
 * Settle an attempt that has no recorded outcome, on a person's word.
 *
 * Used when HCB's granted amount matches neither the amount before the attempt nor the amount after it, so the read back cannot say whether the top-up landed. The admin says which it was, and the answer is written with an audit row. It only acts on a row still in flight, so a row settled meanwhile is left as it is.
 */
export async function settleStuckTopUp(id: string, landed: boolean, actor: Actor): Promise<void> {
	const { ip, userAgent } = await requestInfo()
	const now = formatDbTimestamp(new Date())
	const updated = await db.transaction(async tx => {
		const count = await tx.orm.public.HcbShopGrantTopUp.where({ id })
			.where(row => row.sentAt.isNull())
			.where(row => row.error.isNull())
			.updateAndCount(
				landed
					? {
							error: "Confirmed by an admin: the top-up landed on HCB. Its transaction id was not recorded",
							sentAt: now,
						}
					: { error: "Confirmed by an admin: the top-up did not land on HCB. It is safe to retry" },
			)
		if (count !== 1) return 0
		const settled = await tx.orm.public.HcbShopGrantTopUp.whereUnique({ id })
			.select("shopGrantCardId", "grantHashid", "amountCents", "fromCents")
			.first()
		await logAuditTx(tx, {
			action: AuditAction.ADMIN_TOP_UP_SHOP_GRANT_CARD,
			actorEmail: actor.email,
			actorId: actor.id,
			ip,
			metadata: {
				amountCents: settled?.amountCents ?? null,
				cardId: settled?.shopGrantCardId ?? null,
				fromCents: settled?.fromCents ?? null,
				grantId: settled?.grantHashid ?? null,
				landed,
				resolved: true,
			},
			targetId: id,
			targetType: "HcbShopGrantTopUp",
			userAgent,
		})
		return count
	})
	if (updated !== 1) throw new HttpError("CONFLICT", "That top-up is no longer waiting for a check")
}
