import "server-only"
import { HttpError } from "@/lib/errors"
import {
	type GrantDisbursement,
	type HcbCardGrantSummary,
	listCardGrantDisbursements,
	listOrganizationCardGrants,
	listOrganizationUserIds,
} from "@/lib/hcb"
import { type CardTable, type LegacyProjectKey, type LiveCardRef, loadCardIndexes } from "@/lib/hcb-buffer-indexes"
import {
	BUFFER_TOPUP_MEMO_PREFIX,
	grantedCentsFromDisbursements,
	issuedGrantCents,
	MAKER_RETURN_STATUS,
	memoKind,
	moneyBackCents,
	type ReturnedBy,
	refundSweptCents,
	returnedBy,
	returnedById,
	spentFromReturn,
} from "@/lib/hcb-disbursements"
import { classifyReturn, markCardReturned } from "@/lib/hcb-grant-returns"
import { bareGrantId } from "@/lib/hcb-grant-url"
import db from "@/lib/prisma8"
import type { PrizeCardReturn } from "@/lib/prize-top-up-coins"
import { formatDbTimestamp } from "@/lib/time"

export type { LegacyProjectKey } from "@/lib/hcb-buffer-indexes"
export { legacyProjectKeys } from "@/lib/hcb-buffer-indexes"
export { refuseCancelOrRecordReturn } from "@/lib/hcb-grant-returns"

/**
 * Buffer top-ups: money added by hand on HCB straight into an existing card grant, outside Half Life.
 *
 * A buffer top-up never blocks a card and never counts against a maker's entitlement, so nothing pays from it. It is recorded so the reconciler can tell that a grant's HCB amount is bigger than the amount it was issued for. Money Half Life sent itself (`HcbGrantTopUp`) is a payment and is left to that table.
 */

/** A returned project card with a refund HCB has swept back, which is owed to the maker as a new card. */
export interface SweptRefund {
	cardRowId: string
	refundCents: number
	/** What the returned card spent once the refund is taken off, or null when the sync could not work it out. */
	spentCents: number | null
}

/** A canceled grant with no return disbursement. Carries no names or emails. */
export interface CanceledWithoutReturn {
	amountCents: number
	grantId: string
	memoKinds: string[]
}

/** One return HCB shows, for the sync's report. Carries no names or emails. */
export interface ReturnSeen {
	/** HCB's id for who requested the return, and the id of the grant's maker. Internal ids, no names or emails. */
	byId: ReturnedBy
	expired: boolean
	grantId: string
	grantStatus: string | null
	makerId: string | null
	returnedBy: ReturnedBy
	senderId: string | null
}

/** The identity of one HCB disbursement, so a re-run cannot record it twice. */
export function bufferTopUpKey(grantId: string, disbursement: GrantDisbursement, index = 0): string {
	const base = `${bareGrantId(grantId)}|${disbursement.createdAt ?? ""}|${disbursement.amountCents}|${disbursement.memo ?? ""}`
	// Without a time, the transaction id is the stable half of the identity; two rows with neither are
	// indistinguishable by content and used to collapse into one record, so the position keeps them apart.
	if (disbursement.createdAt !== null) return base
	return `${base}|${disbursement.transactionId ?? String(index)}`
}

export interface SitePayment {
	amountCents: number
	grantHashid: string
	/** The HCB transaction the payment landed as. A disbursement sharing it is definitely this payment. */
	transactionId?: string | null
}

/**
 * The disbursements on one grant that are buffer top-ups.
 *
 * A positive top-up that is one of Half Life's own payments is that payment, not a buffer top-up. The pairing is
 * one-to-one: a payment can explain one disbursement, and the rest stay buffer top-ups. Matching by transaction id
 * first is exact; the amount is only a fallback for a payment with no id recorded. Dropping every disbursement that
 * merely matched an amount hid a hand top-up of the same size, and treating a landed-but-unsent payment as a buffer
 * top-up inflated the grant's original amount.
 */
export function selectBufferTopUps(
	disbursements: readonly GrantDisbursement[],
	sitePayments: readonly SitePayment[],
	grantId: string,
): GrantDisbursement[] {
	const bare = bareGrantId(grantId)
	const payments = sitePayments.filter(payment => bareGrantId(payment.grantHashid) === bare)
	const candidates = disbursements.filter(
		d => d.amountCents > 0 && Boolean(d.memo?.startsWith(BUFFER_TOPUP_MEMO_PREFIX)),
	)

	const unmatched = [...candidates]
	const byTransaction = unmatched.filter(d => d.transactionId !== null && d.transactionId !== undefined)
	for (const disbursement of byTransaction) {
		const index = payments.findIndex(payment => payment.transactionId === disbursement.transactionId)
		if (index === -1) continue
		payments.splice(index, 1)
		unmatched.splice(unmatched.indexOf(disbursement), 1)
	}

	// What is left could still be a payment whose id the site never recorded. Pair by amount, one for one.
	for (const disbursement of unmatched.slice()) {
		const index = payments.findIndex(payment => payment.amountCents === disbursement.amountCents)
		if (index === -1) continue
		payments.splice(index, 1)
		unmatched.splice(unmatched.indexOf(disbursement), 1)
	}
	return unmatched
}

/**
 * One HCB grant that belongs to a legacy project. `returnedCents` is null while HCB still holds the balance, so the project
 * cannot be paid until every copy has come back. `returnSenderId` is who HCB recorded as sending the balance back.
 */
export interface LegacyCopy {
	/** HCB's amount for the grant: what it was issued for, plus every top-up, so spend is this less the returned balance. */
	grantAmountCents: number
	grantId: string
	hcbStatus: string | null
	returnedCents: number | null
	returnSenderId: string | null
	themeProjectId: string
}

/**
 * The project a grant was issued for: the only one with the same owner email and an export amount equal to the grant's
 * amount before top-ups. Null when no project fits or more than one does, because a guess would pay the wrong project.
 */
export function matchLegacyProject(
	grant: { email: string | null; originalCents: number },
	projects: readonly LegacyProjectKey[],
): string | null {
	if (grant.email === null) return null
	const email = grant.email.trim().toLowerCase()
	const matches = projects.filter(
		project => project.email.trim().toLowerCase() === email && project.amountsCents.includes(grant.originalCents),
	)
	return matches.length === 1 ? (matches[0]?.themeProjectId ?? null) : null
}

/** A project card a live run would mark RETURNED, with the HCB status it would store. A dry run hands these to the coin pass as a preview. */
export interface PendingReturn {
	hcbStatus: string | null
	id: string
	spentCents: number | null
}

export interface BufferTopUpSyncResult {
	alreadyRecorded: number
	/** Canceled grants with no return disbursement at all. Only a dry run reports them. */
	canceledWithoutReturn: CanceledWithoutReturn[]
	dryRun: boolean
	/** How many grants HCB reports under each status, so the values a return can take can be read off a live run. */
	grantStatuses: { [_: string]: number }
	grantsScanned: number
	/** Every HCB grant with no card row that belongs to a legacy project, with its return. The coin pass pays a project once all of its copies are back. */
	legacyCopies: LegacyCopy[]
	/** The project cards a dry run would mark RETURNED, so the coin pass can preview what a live run pays. Empty on a live run, which writes them first. */
	pendingReturns: PendingReturn[]
	/** Prize cards HCB shows as handed back, whose unspent top-up coins `syncPrizeTopUpReturns` pays. */
	prizeReturns: PrizeCardReturn[]
	recorded: number
	/** Returned project cards whose refund has been swept back to the organisation. */
	refunds: SweptRefund[]
	/** Live project or shop card rows the sync marked RETURNED. */
	returnedMarked: number
	/** Every return HCB shows, with who asked for it. Only a dry run reports them, so a live run keeps its response small. */
	returnsSeen: ReturnSeen[]
	topUpsFound: number
}

interface FreshBufferTopUp {
	amountCents: number
	disbursementKey: string
	hcbCardGrantId: string
	hcbCreatedAt: string | null
	memo: string | null
}

/**
 * One grant's classification against the indexes: its return, its legacy-project copy, and its buffer top-ups not already recorded.
 *
 * Reads disbursements (throwing, so a half-read grant stops the run before anything is written) and marks each top-up key known as it goes, so a later grant cannot re-record it. The caller merges the pieces into its run totals.
 */
async function classifyGrant(
	grant: HcbCardGrantSummary,
	ctx: {
		known: Set<string>
		knownGrantIds: Set<string>
		legacyProjects: LegacyProjectKey[]
		liveCards: Map<string, LiveCardRef>
		sitePayments: readonly SitePayment[]
		teamUserIds: ReadonlySet<string>
	},
): Promise<{
	alreadyRecorded: number
	canceledWithoutReturn: CanceledWithoutReturn | null
	freshTopUps: FreshBufferTopUp[]
	legacyCopy: LegacyCopy | null
	prizeReturn: PrizeCardReturn | null
	refund: SweptRefund | null
	returnSeen: ReturnSeen | null
	returned: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	} | null
	topUpsFound: number
}> {
	const { known, knownGrantIds, legacyProjects, liveCards, sitePayments, teamUserIds } = ctx
	const read = await listCardGrantDisbursements(grant.id)
	if (read.kind === "unreadable")
		throw new HttpError(
			"INTERNAL",
			`HCB's disbursements for grant ${bareGrantId(grant.id)} could not be read, so nothing was synced`,
		)
	const { emptyCancel, found, hcbStatus } = await classifyReturn(grant, read.rows)
	const returnSeen: ReturnSeen | null = found?.disbursement.createdAt
		? {
				byId: returnedById(found.disbursement.senderId, grant.ownerId),
				expired: found.expired,
				grantId: bareGrantId(grant.id),
				grantStatus: grant.status,
				makerId: grant.ownerId,
				returnedBy: returnedBy(found.disbursement.senderEmail, grant.email),
				senderId: found.disbursement.senderId,
			}
		: null
	const canceledWithoutReturn: CanceledWithoutReturn | null =
		found === null && !emptyCancel && grant.status === "canceled"
			? {
					amountCents: grant.amountCents,
					grantId: bareGrantId(grant.id),
					memoKinds: [...new Set(read.rows.map(d => memoKind(d.memo)))],
				}
			: null
	// An empty cancel has no disbursement to date it, so it is dated to the run that saw it.
	let returnedAt = found !== null && !found.expired ? found.disbursement.createdAt : null
	if (emptyCancel) returnedAt = new Date().toISOString()
	const liveCardId = liveCards.get(bareGrantId(grant.id))
	const buffered = selectBufferTopUps(read.rows, sitePayments, grant.id)
	let legacyCopy: LegacyCopy | null = null
	// Every copy of a grant that belongs to a legacy project, whether HCB still holds its balance or not: a project is only
	// paid once all of its copies have come back, and its spend is the total across them.
	if (!knownGrantIds.has(bareGrantId(grant.id))) {
		const topUpCents =
			buffered.reduce((sum, d) => sum + d.amountCents, 0)
			+ sitePayments
				.filter(p => bareGrantId(p.grantHashid) === bareGrantId(grant.id))
				.reduce((sum, p) => sum + p.amountCents, 0)
		// A withdrawal lowers HCB's amount below the figure the export row was written for, so the net amount can miss a grant that paid.
		// The amount HCB first gave the grant is offered as well, from the disbursements already read, as the reconciler offers it.
		const netProjectId = matchLegacyProject(
			{ email: grant.email, originalCents: grant.amountCents - topUpCents },
			legacyProjects,
		)
		const issuedCents = issuedGrantCents(read.rows)
		const issuedProjectId =
			issuedCents === null
				? null
				: matchLegacyProject({ email: grant.email, originalCents: issuedCents }, legacyProjects)
		const themeProjectId = netProjectId ?? issuedProjectId
		if (themeProjectId !== null)
			legacyCopy = {
				grantAmountCents: grant.amountCents,
				grantId: bareGrantId(grant.id),
				hcbStatus,
				returnedCents: found ? found.disbursement.amountCents : emptyCancel ? 0 : null,
				returnSenderId: found?.disbursement.senderId ?? null,
				themeProjectId,
			}
	}
	let returnedEntry: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	} | null = null
	let prizeReturn: PrizeCardReturn | null = null
	if (returnedAt !== null && liveCardId) {
		// Granted is read off HCB's own disbursements (see grantedCentsFromDisbursements): the row's amount may
		// already include a top-up, so the row plus every top-up would count it twice and take it out of the
		// maker's coins as spend. Only when HCB names no amount first given does the row amount plus the
		// recorded top-ups stand in, as it did before.
		// Spent is what that left once HCB sent money back, counting every return and withdrawal and not only the hand-back that marked the row returned.
		// A withdrawal an admin took back was never spent by the maker, so counting it as spend would take it out of their coins as well as out of the grant.
		// A returned row's spend is recomputed this way every run, so a card recorded before this measured it
		// from the disbursements is corrected. With no disbursement figure to read, a spend the row already has is kept.
		const siteTopUps = sitePayments.filter(p => bareGrantId(p.grantHashid) === bareGrantId(grant.id))
		const fromDisbursements = grantedCentsFromDisbursements(read.rows)
		const grantedCents =
			fromDisbursements
			?? (liveCardId.amountCents ?? 0)
				+ buffered.reduce((sum, d) => sum + d.amountCents, 0)
				+ siteTopUps.reduce((sum, p) => sum + p.amountCents, 0)
		const computedCents = spentFromReturn(grantedCents, moneyBackCents(read.rows, teamUserIds))
		let spentCents: number | null = null
		if (liveCardId.table === "project" && liveCardId.amountCents !== null)
			spentCents = fromDisbursements === null ? (liveCardId.spentCents ?? computedCents) : computedCents
		if (liveCardId.table === "shop" && fromDisbursements !== null && computedCents !== null)
			prizeReturn = {
				cardId: liveCardId.id,
				grantedCents: fromDisbursements,
				hcbStatus,
				spentCents: computedCents,
			}
		returnedEntry = { hcbStatus, id: liveCardId.id, returnedAt, spentCents, table: liveCardId.table }
	}
	const refundCents =
		returnedEntry?.table === "project" && hcbStatus === MAKER_RETURN_STATUS ? refundSweptCents(read.rows) : 0
	const refund: SweptRefund | null =
		returnedEntry !== null && refundCents > 0
			? { cardRowId: returnedEntry.id, refundCents, spentCents: returnedEntry.spentCents }
			: null
	const freshTopUps: FreshBufferTopUp[] = []
	let alreadyRecorded = 0
	for (const [index, disbursement] of buffered.entries()) {
		const key = bufferTopUpKey(grant.id, disbursement, index)
		if (known.has(key)) {
			alreadyRecorded++
			continue
		}
		known.add(key)
		freshTopUps.push({
			amountCents: disbursement.amountCents,
			disbursementKey: key,
			hcbCardGrantId: bareGrantId(grant.id),
			hcbCreatedAt: disbursement.createdAt,
			memo: disbursement.memo,
		})
	}
	return {
		alreadyRecorded,
		canceledWithoutReturn,
		freshTopUps,
		legacyCopy,
		prizeReturn,
		refund,
		returned: returnedEntry,
		returnSeen,
		topUpsFound: buffered.length,
	}
}

/**
 * Read every card grant's disbursements from HCB and record any buffer top-up not already stored.
 *
 * Fails closed: an unreadable grant stops the run before anything is written, so a half-read list can never make a top-up look absent.
 */
export async function syncBufferTopUps(input: { dryRun: boolean }): Promise<BufferTopUpSyncResult> {
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable")
		throw new HttpError("INTERNAL", "HCB's card grant list could not be read, so nothing was synced")

	// Half Life's own top-ups, into project cards and into prize cards. Anything else on a grant is a buffer top-up.
	const sitePayments = [
		...(await db.orm.public.HcbGrantTopUp.where(topUp => topUp.sentAt.isNotNull())
			.select("amountCents", "grantHashid", "transactionId")
			.all()),
		...(await db.orm.public.HcbShopGrantTopUp.where(topUp => topUp.sentAt.isNotNull())
			.select("amountCents", "grantHashid", "transactionId")
			.all()),
	]
	const known = new Set(
		(await db.orm.public.HcbBufferTopUp.where({}).select("disbursementKey").all()).map(row => row.disbursementKey),
	)

	const fresh: FreshBufferTopUp[] = []
	const { knownGrantIds, legacyProjects, liveCards } = await loadCardIndexes()
	// Who is on the organisation's team decides whether a withdrawal is an admin takeback or a payment for parts.
	const teamUserIds = await listOrganizationUserIds()
	const legacyCopies: LegacyCopy[] = []

	let topUpsFound = 0
	let alreadyRecorded = 0
	const returned: {
		hcbStatus: string | null
		id: string
		returnedAt: string
		spentCents: number | null
		table: CardTable
	}[] = []
	const grantStatuses: { [_: string]: number } = {}
	const returnsSeen: ReturnSeen[] = []
	const refunds: SweptRefund[] = []
	const prizeReturns: PrizeCardReturn[] = []
	const canceledWithoutReturn: CanceledWithoutReturn[] = []
	for (const grant of list.rows) {
		const statusKey = grant.status ?? "unreported"
		grantStatuses[statusKey] = (grantStatuses[statusKey] ?? 0) + 1
		const classified = await classifyGrant(grant, {
			known,
			knownGrantIds,
			legacyProjects,
			liveCards,
			sitePayments,
			teamUserIds,
		})
		topUpsFound += classified.topUpsFound
		alreadyRecorded += classified.alreadyRecorded
		fresh.push(...classified.freshTopUps)
		if (classified.returnSeen) returnsSeen.push(classified.returnSeen)
		if (classified.canceledWithoutReturn) canceledWithoutReturn.push(classified.canceledWithoutReturn)
		if (classified.legacyCopy) legacyCopies.push(classified.legacyCopy)
		if (classified.returned) returned.push(classified.returned)
		if (classified.prizeReturn) prizeReturns.push(classified.prizeReturn)
		if (classified.refund) refunds.push(classified.refund)
	}

	let returnedMarked = 0
	if (!input.dryRun)
		for (const card of returned)
			if (await markCardReturned(card.table, card.id, card.returnedAt, card.hcbStatus, card.spentCents))
				returnedMarked += 1

	if (!input.dryRun && fresh.length > 0)
		await db.orm.public.HcbBufferTopUp.createAll(
			fresh.map(row => ({
				amountCents: row.amountCents,
				disbursementKey: row.disbursementKey,
				hcbCardGrantId: row.hcbCardGrantId,
				hcbCreatedAt: row.hcbCreatedAt === null ? null : formatDbTimestamp(new Date(row.hcbCreatedAt)),
				memo: row.memo,
			})),
		)

	return {
		alreadyRecorded,
		canceledWithoutReturn: input.dryRun ? canceledWithoutReturn : [],
		dryRun: input.dryRun,
		grantStatuses,
		grantsScanned: list.rows.length,
		legacyCopies,
		pendingReturns: input.dryRun
			? returned
					.filter(r => r.table === "project")
					.map(r => ({ hcbStatus: r.hcbStatus, id: r.id, spentCents: r.spentCents }))
			: [],
		prizeReturns,
		recorded: input.dryRun ? 0 : fresh.length,
		refunds,
		returnedMarked,
		returnsSeen: input.dryRun ? returnsSeen : [],
		topUpsFound,
	}
}

/** Recorded buffer top-up cents per HCB grant, keyed by the bare hashid. The reconciler adds these back to a grant's amount before matching it to a CSV row. */
export async function bufferTopUpCentsByGrant(): Promise<Map<string, number>> {
	const totals = new Map<string, number>()
	for (const row of await db.orm.public.HcbBufferTopUp.where({}).select("amountCents", "hcbCardGrantId").all())
		totals.set(row.hcbCardGrantId, (totals.get(row.hcbCardGrantId) ?? 0) + row.amountCents)
	return totals
}
