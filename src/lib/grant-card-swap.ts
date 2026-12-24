import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { appendLedgerEntry, getBalances, lockUserCredit } from "@/lib/currency"
import { HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { grantReturnCapUsd } from "@/lib/grant-card-policy"
import { type CardRow, claimRow, MIN_REISSUE_CENTS, sendCard } from "@/lib/grant-card-reissue"
import { markAmbiguous, markFailed, refreshBatch } from "@/lib/grant-card-state"
import { grantReturnCoins } from "@/lib/grant-return-coins"
import { isIdentityVerified } from "@/lib/hca-profile"
import { isHcbConfigured } from "@/lib/hcb"
import { isPayableReturn, PRE_ACTIVATION_STATUS } from "@/lib/hcb-disbursements"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { plural } from "@/lib/numbers"
import db, { type DbOrTx } from "@/lib/prisma8"

/**
 * Sending a returned or converted card's money again as a new grant.
 *
 * A swap takes back the coins paid for a returned card, for a maker who needs the money after all, such as for a reprint. A converted card paid no coins: HCB cancelled it and opened a reimbursement report, which its API can neither read nor close, so staff delete the report there by hand and confirm it here.
 *
 * The new card is tracked like any reissue, so returning it pays its unspent part as coins. Only what was left of the cap can be sent: what the maker already spent is not paid a second time.
 */

export interface CoinSwapPreview {
	/** What would be sent. */
	amountCents: number
	/** Coins taken from the maker for it. */
	coinsToTake: number
	/** Left of the grant after everything its cards spent. */
	leftCents: number
	projectId: string
	spendableCoins: number
	spentCents: number
}

export interface CoinSwapResult extends CoinSwapPreview {
	/** The new card's row id. */
	cardId: string
}

type Source = "returned" | "converted"

/** The status a converted card's row keeps: HCB sends its balance back under its system account, so nobody is named. */
const CONVERTED_STATUS = "canceled"

interface Plan extends CoinSwapPreview {
	existing: CardRow | null
	returned: CardRow
	title: string
}

const refuse = (message: string): never => {
	throw new HttpError("CONFLICT", message)
}

/** Everything a swap depends on, checked. Throws why it cannot be done. Read under the maker's credit lock before anything is taken. */
async function plan(client: DbOrTx, cardId: string, requestedCents: number | undefined, source: Source): Promise<Plan> {
	const returned = await client.orm.public.HcbGrantCard.where({ id: cardId }).first()
	if (!returned) throw new HttpError("NOT_FOUND", "Card grant not found")
	if (returned.phase !== Phase.DESIGN || returned.status !== HcbGrantCardStatus.RETURNED || returned.supersededAt)
		return refuse("Only a returned design grant card can be sent again")
	if (source === "returned" && !isPayableReturn(returned.hcbStatus))
		return refuse("HCB does not show this card as a plain return, so there are no coins to swap")
	if (source === "converted" && returned.hcbStatus !== CONVERTED_STATUS)
		return refuse("This card was not converted to a reimbursement")

	const project = await client.orm.public.ThemeProject.where({ id: returned.themeProjectId })
		.select("deletedAt", "designStatus", "grantUsd", "id", "tier", "title")
		.include("user", user => user.select("bannedAt", "fraudFlagged", "id", "suspendedUntil"))
		.first()
	if (!project?.user || project.deletedAt) return refuse("Project no longer exists")
	if (project.designStatus !== PhaseStatus.approved) return refuse("Design is no longer approved")
	const blocked = payoutBlockReason(project.user)
	if (blocked !== null) return refuse(blocked)
	const declined = await client.orm.public.PhaseSubmission.where({
		fundingDeclined: true,
		phase: Phase.DESIGN,
		themeProjectId: project.id,
	})
		.select("id")
		.first()
	if (declined) return refuse("Parts funding was declined")

	const cards = await client.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: project.id }).all()
	const found = cards.find(card => card.reissueOfId === returned.id) ?? null
	if (
		found?.status === HcbGrantCardStatus.ISSUED
		|| found?.status === HcbGrantCardStatus.RETURNED
		|| found?.status === HcbGrantCardStatus.CANCELED
	)
		return refuse("This card was already reissued")
	if (found?.status === HcbGrantCardStatus.AMBIGUOUS)
		return refuse("An earlier attempt has no recorded outcome. Use Check HCB on its card first")
	const live = new Set<HcbGrantCardStatus>([
		HcbGrantCardStatus.PENDING,
		HcbGrantCardStatus.ISSUED,
		HcbGrantCardStatus.AMBIGUOUS,
	])
	if (cards.some(card => card.id !== found?.id && !card.supersededAt && live.has(card.status)))
		return refuse("The project already has another card")

	let spentCents = 0
	for (const card of cards) {
		if (card.status !== HcbGrantCardStatus.RETURNED && card.status !== HcbGrantCardStatus.CANCELED) continue
		const spent = card.spentCents ?? (card.hcbStatus === PRE_ACTIVATION_STATUS ? 0 : null)
		if (spent === null) return refuse("What an earlier card spent is not known yet")
		spentCents += spent
	}
	const capUsd = grantReturnCapUsd(project.grantUsd, project.tier)
	if (capUsd === null) return refuse("No tier or approved grant to cap the amount at")
	const capLeftCents = Math.round(capUsd * 100) - spentCents
	// A conversion's report is capped at what was on the card, which can be less than what is left of the grant.
	const cardLeftCents = source === "converted" ? returned.amountCents - (returned.spentCents ?? 0) : capLeftCents
	const leftCents = Math.max(0, Math.min(capLeftCents, cardLeftCents))

	// A retry sends what the first attempt recorded, which is what HCB is searched for.
	const amountCents = found?.amountCents ?? requestedCents ?? leftCents
	if (found && requestedCents !== undefined && requestedCents !== found.amountCents)
		return refuse(`An earlier attempt was for ${formatUsd(found.amountCents / 100)}, so retry with that amount`)
	if (amountCents < MIN_REISSUE_CENTS) return refuse("The amount must be at least $1")
	if (amountCents > leftCents) return refuse(`Only ${formatUsd(leftCents / 100)} of the grant is left`)

	const rows = await client.orm.public.LedgerEntry.where({
		kind: LedgerKind.GRANT_RETURN_COINS,
		themeProjectId: project.id,
	})
		.select("amount")
		.all()
	const paid = rows.reduce((sum, row) => sum + row.amount, 0)
	const after = grantReturnCoins(capUsd, spentCents + amountCents)
	const { spendable } = await getBalances(client, returned.userId)
	let coinsToTake = 0
	if (source === "converted") {
		if (paid > after) return refuse(`The maker was already paid ${plural(paid, "coin")} for this project`)
	} else {
		// An interrupted attempt has already taken its coins. Any other figure than the card spend gives was settled by another path.
		const alreadyTaken = found !== null && paid === after
		if (!alreadyTaken && paid !== grantReturnCoins(capUsd, spentCents))
			return refuse(
				`The maker was paid ${plural(paid, "coin")} for this project, which does not match what its cards spent. Wait for the next HCB sync, or handle it by hand`,
			)
		coinsToTake = alreadyTaken ? 0 : paid - after
		if (coinsToTake > spendable)
			return refuse(`The maker has ${plural(spendable, "coin")}, and this takes ${coinsToTake}`)
	}

	return {
		amountCents,
		coinsToTake,
		existing: found,
		leftCents,
		projectId: project.id,
		returned,
		spendableCoins: spendable,
		spentCents,
		title: project.title,
	}
}

const toPreview = ({ existing: _existing, returned: _returned, title: _title, ...preview }: Plan): CoinSwapPreview =>
	preview

/** What a swap would send and take. Writes nothing. */
export const previewCoinSwap = async (cardId: string, amountCents?: number): Promise<CoinSwapPreview> =>
	toPreview(await plan(db, cardId, amountCents, "returned"))

/** What reissuing a converted card would send. Writes nothing. */
export const previewConvertedReissue = async (cardId: string, amountCents?: number): Promise<CoinSwapPreview> =>
	toPreview(await plan(db, cardId, amountCents, "converted"))

/** Take back the coins, then send the new grant. The coins go back if HCB definitely did not create it. */
export const swapCoinsForGrant = (
	cardId: string,
	requestedCents: number | undefined,
	admin: { email: string | null; id: string },
): Promise<CoinSwapResult> => sendAgain(cardId, requestedCents, "returned", admin)

/** Send a converted card's money as a new grant. Only call it once its reimbursement report is deleted on HCB, or the maker is paid twice. */
export const reissueConvertedCard = (
	cardId: string,
	requestedCents: number | undefined,
	admin: { email: string | null; id: string },
): Promise<CoinSwapResult> => sendAgain(cardId, requestedCents, "converted", admin)

async function sendAgain(
	cardId: string,
	requestedCents: number | undefined,
	source: Source,
	admin: { email: string | null; id: string },
): Promise<CoinSwapResult> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")
	const first = await plan(db, cardId, requestedCents, source)
	if (!(await isIdentityVerified(first.returned.userId))) refuse("Maker's identity is not verified")

	const claim = await claimRow(first.returned, first.amountCents, first.existing)
	if (!claim) return refuse("Another request is sending this card. Try again in a few minutes")
	const { row } = claim

	const taken = await db
		.transaction(async tx => {
			await lockUserCredit(tx, row.userId)
			// The row just claimed is this attempt's own, so the plan reads it as the one to retry.
			const fresh = await plan(tx, cardId, row.amountCents, source)
			if (fresh.coinsToTake > 0)
				await appendLedgerEntry(tx, {
					amount: -fresh.coinsToTake,
					createdById: admin.id,
					kind: LedgerKind.GRANT_RETURN_COINS,
					note: `Coins for ${fresh.title} swapped back for a ${formatUsd(row.amountCents / 100)} grant`,
					themeProjectId: fresh.projectId,
					userId: row.userId,
				})
			return fresh
		})
		.catch(async err => {
			await markFailed(row.id, "Not sent: the reissue was refused")
			throw err
		})

	const unsent = await sendCard(row, claim.attemptedAt, first.title).catch(async err => {
		await markAmbiguous(row.id, "The attempt was cut off. Check HCB before retrying")
		throw err
	})
	if (unsent?.mayHaveLanded) await markAmbiguous(row.id, unsent.reason)
	else if (unsent) {
		await markFailed(row.id, unsent.reason)
		if (taken.coinsToTake > 0)
			await db.transaction(async tx => {
				await lockUserCredit(tx, row.userId)
				await appendLedgerEntry(tx, {
					amount: taken.coinsToTake,
					createdById: admin.id,
					kind: LedgerKind.GRANT_RETURN_COINS,
					note: `Coins for ${first.title} given back: the grant was not created`,
					themeProjectId: taken.projectId,
					userId: row.userId,
				})
			})
	}
	await refreshBatch(row.batchId)
	await logAudit({
		action: AuditAction.ADMIN_ISSUE_GRANT_CARD,
		actorEmail: admin.email,
		actorId: admin.id,
		metadata: {
			amountCents: row.amountCents,
			cardRowId: row.id,
			coinsTaken: unsent && !unsent.mayHaveLanded ? 0 : taken.coinsToTake,
			error: unsent?.reason ?? null,
			reissueOfId: cardId,
			...(source === "converted" ? { reportDeletedConfirmed: true } : {}),
		},
		targetId: taken.projectId,
		targetType: "ThemeProject",
	})
	if (unsent)
		refuse(
			unsent.mayHaveLanded
				? `${unsent.reason}. Use Check HCB on the new card before trying again${taken.coinsToTake > 0 ? ". The coins stay taken until then" : ""}`
				: `${unsent.reason}. ${source === "converted" ? "Nothing was sent" : "No coins were taken"}`,
		)
	return { ...toPreview(taken), cardId: row.id }
}
