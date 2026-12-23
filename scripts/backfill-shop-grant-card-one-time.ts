import { AuditAction, logAuditTx } from "../src/lib/audit"
import { HcbGrantCardStatus } from "../src/lib/enums"
import { messageOf } from "../src/lib/errors"
import {
	type HcbCardGrantSummary,
	isHcbConfigured,
	listOrganizationCardGrants,
	readCardGrantSpend,
	updateCardGrantOneTimeUse,
} from "../src/lib/hcb"
import db from "../src/lib/prisma8"
import { loadPrizeTopUps } from "../src/lib/prize-top-up-coins"
import { coinPaidCents } from "../src/lib/prize-top-up-coins-policy"
import {
	type OneTimeCandidate,
	type OneTimeDecision,
	oneTimeDecision,
} from "../src/lib/shop-grant-card-one-time-policy"
import { shopCardTargetCents } from "../src/lib/shop-grant-card-topup-policy"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Turns the live shop cards issued before every new card was one-time into one-time cards, where the rule allows it.
 *
 * A card is flipped only when nothing has been spent from it, it is still open and the buyer's, and it already holds the coins its order spent (`oneTimeDecision`). A card that has been used stays reusable, and so does one still short of its coins: the top-up sweep finishes those, and a later run flips them once they are funded.
 *
 * Each flip is made on HCB first, then recorded on the card's row and in the audit log. The spend is read again just before the flip, so a card used since the list was read is left alone. Re-running is safe: a card already flipped is no longer a candidate, and a flip that landed on HCB but was not recorded is repeated harmlessly.
 *
 *   bun --conditions=react-server scripts/backfill-shop-grant-card-one-time.ts
 *       Dry run. Lists every reusable live shop card and what would happen to it. Writes nothing and changes nothing on HCB.
 *
 *   bun --conditions=react-server scripts/backfill-shop-grant-card-one-time.ts --apply
 *       Flips the cards the rule allows. `--limit N` flips at most N of them.
 *
 * Columns, tab-separated: card id, order, HCB grant, decision, reason, granted, coins spent, spent, balance. The summary goes to stderr.
 */

const apply = process.argv.includes("--apply")

/** `--limit N` flips at most N cards, so the first real flip can be checked on HCB before the rest. */
function limitFromArgs(): number {
	const index = process.argv.indexOf("--limit")
	if (index === -1) return Number.POSITIVE_INFINITY
	const value = Number(process.argv[index + 1])
	if (!Number.isInteger(value) || value < 1) throw new Error("--limit takes a whole number of at least 1")
	return value
}

const limit = limitFromArgs()

interface Assessment {
	balance: number | null
	cardId: string
	decision: OneTimeDecision
	granted: number | null
	grantId: string | null
	orderNumber: number | null
	spent: number | null
	target: number | null
}

const dollars = (cents: number | null): string => (cents === null ? "-" : `$${(cents / 100).toFixed(2)}`)

/** Tabs and newlines would break the one-line-per-card shape. */
const oneLine = (value: string): string => value.replaceAll(/[\t\r\n]+/g, " ").trim()

async function assess(
	card: { email: string; hcbCardGrantId: string | null; id: string; shopOrderId: string },
	orders: Map<string, { orderNumber: number; totalCredits: number }>,
	grants: Map<string, HcbCardGrantSummary>,
): Promise<Assessment> {
	const order = orders.get(card.shopOrderId)
	const grantId = card.hcbCardGrantId
	const grant = grantId === null ? undefined : grants.get(grantId)
	const orderCents = order ? shopCardTargetCents(order.totalCredits) : null
	// Coins the buyer paid on top are not part of what the order owes, the same as the sweep counts them.
	const topUps = (await loadPrizeTopUps(db, [card.shopOrderId])).get(card.id) ?? []
	const base = {
		balance: null,
		cardId: card.id,
		granted: grant?.amountCents ?? null,
		grantId,
		orderNumber: order?.orderNumber ?? null,
		spent: null,
		target: orderCents === null ? null : orderCents + coinPaidCents(topUps),
	}
	if (!order) return { ...base, decision: { flip: false, reason: "The order no longer exists" } }
	if (grantId === null) return { ...base, decision: { flip: false, reason: "The card has no HCB grant" } }
	if (!grant) return { ...base, decision: { flip: false, reason: "HCB has no grant with this id" } }

	const spend = await readCardGrantSpend(grantId).catch(() => null)
	if (!spend) return { ...base, decision: { flip: false, reason: "HCB refused to read the grant" } }

	const candidate: OneTimeCandidate = {
		balanceCents: spend.balanceCents,
		cardEmail: card.email,
		grantEmail: grant.email,
		grantedCents: spend.amountCents ?? grant.amountCents,
		grantStatus: grant.status,
		hasCard: spend.cardId !== null,
		spentCents: spend.spentCents,
		targetCents: base.target,
	}
	return {
		...base,
		balance: spend.balanceCents,
		decision: oneTimeDecision(candidate),
		granted: candidate.grantedCents,
		spent: spend.spentCents ?? (spend.cardId === null ? 0 : null),
	}
}

async function main(): Promise<void> {
	const cards = await db.orm.public.HcbShopGrantCard.where({ oneTimeUse: false, status: HcbGrantCardStatus.ISSUED })
		.where(card => card.hcbCardGrantId.isNotNull())
		.select("email", "hcbCardGrantId", "id", "shopOrderId")
		.all()
	if (cards.length === 0) {
		console.error("no reusable live shop cards to check")
		return
	}
	// HCB is only needed once there is a card to check, so an empty database reports without it.
	if (!isHcbConfigured()) throw new Error("HCB is not configured, so the cards cannot be checked")

	const orderIds = [...new Set(cards.map(card => card.shopOrderId))]
	const orderRows = await db.orm.public.ShopOrder.where(order => order.id.in(orderIds))
		.select("id", "orderNumber", "totalCredits")
		.all()
	const orders = new Map(orderRows.map(order => [order.id, order] as const))

	// One read of the organisation's grants, which is how the owner and status are checked. An unreadable list checks nothing.
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable") throw new Error("HCB's card grant list could not be read, so nothing was checked")
	const grants = new Map(list.rows.map(grant => [grant.id, grant] as const))

	const assessments: Assessment[] = []
	for (const card of cards) assessments.push(await assess(card, orders, grants))
	assessments.sort((a, b) => a.cardId.localeCompare(b.cardId))

	console.log(["card", "order", "grant", "decision", "reason", "granted", "coins", "spent", "balance"].join("\t"))
	for (const row of assessments)
		console.log(
			[
				row.cardId,
				row.orderNumber === null ? "-" : `#${row.orderNumber}`,
				row.grantId,
				row.decision.flip ? "flip" : "skip",
				row.decision.flip ? "-" : oneLine(row.decision.reason),
				dollars(row.granted),
				dollars(row.target),
				dollars(row.spent),
				dollars(row.balance),
			].join("\t"),
		)

	const flips = assessments.filter(row => row.decision.flip)
	console.error(
		`${flips.length} of ${assessments.length} reusable live shop card(s) can be made one-time, ${assessments.length - flips.length} stay reusable`,
	)
	if (!apply) {
		console.error("dry run: nothing was changed. Pass --apply to flip the cards that can be")
		return
	}

	let failed = 0
	let flipped = 0
	for (const row of flips.slice(0, limit)) {
		const card = cards.find(candidate => candidate.id === row.cardId)
		if (!card || !row.grantId) continue
		// Read again just before the flip: a card used since the list was read stays reusable.
		const fresh = await assess(card, orders, grants)
		if (!fresh.decision.flip) {
			console.error(`left reusable on recheck: ${row.cardId}: ${fresh.decision.reason}`)
			continue
		}
		let answered: HcbCardGrantSummary
		try {
			answered = await updateCardGrantOneTimeUse(row.grantId, true)
		} catch (err) {
			failed += 1
			console.error(`HCB refused to make ${row.grantId} one-time: ${messageOf(err)}`)
			continue
		}
		// Only a card HCB reads back as one-time is recorded as one-time.
		if (answered.oneTimeUse !== true) {
			failed += 1
			console.error(
				`HCB did not confirm ${row.grantId} is one-time (it reads ${answered.oneTimeUse}). Nothing was recorded`,
			)
			continue
		}
		try {
			await db.transaction(async tx => {
				await tx.orm.public.HcbShopGrantCard.where({ id: row.cardId }).updateFirst({ oneTimeUse: true })
				await logAuditTx(tx, {
					action: AuditAction.ADMIN_UPDATE_GRANT_CARD_ONE_TIME_USE,
					actorEmail: null,
					actorId: null,
					metadata: {
						after: { oneTimeUse: true },
						before: { oneTimeUse: false },
						change: "Made reusable card one-time, from the one-time backfill",
						grantId: row.grantId,
						orderNumber: row.orderNumber,
					},
					targetId: row.cardId,
					targetType: "HcbShopGrantCard",
				})
			})
		} catch (err) {
			failed += 1
			// HCB has already changed, so say so loudly. A re-run repeats the flip, which HCB accepts again.
			console.error(
				`HCB is one-time but the row was not recorded: card ${row.cardId}, grant ${row.grantId}. Re-run to record it. ${messageOf(err)}`,
			)
			continue
		}
		flipped += 1
		console.log(`flipped ${row.cardId} (${row.grantId})`)
	}
	console.error(`made ${flipped} card(s) one-time`)
	if (failed > 0) process.exitCode = 1
}

await runBackfill(main)
