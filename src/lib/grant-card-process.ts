import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { requestInfo } from "@/lib/audit"
import { HcbGrantCardStatus, Phase, PhaseStatus } from "@/lib/enums"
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
	toOutcome,
} from "@/lib/grant-card-state"
import { isIdentityVerified } from "@/lib/hca-profile"
import {
	cancelCardGrant,
	createCardGrant,
	isHcbConfigured,
	listOrganizationCardGrants,
	reconcileCardGrantIssue,
} from "@/lib/hcb"
import { bareGrantId } from "@/lib/hcb-buffer-topups"
import { payoutBlockReason } from "@/lib/moderation"
import { formatUsd } from "@/lib/money"
import { notifyFundingIssued } from "@/lib/notifications"
import { configuredOrigin } from "@/lib/origin"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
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

const findCandidates = (batchId: string, cutoff: Date, limit: number) =>
	db.orm.public.HcbGrantCard.where({
		batchId,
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
			"phase",
			"purpose",
			"themeProjectId",
			"userId",
		)
		.all()

const findProject = (themeProjectId: string) =>
	db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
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

type CandidateRow = Awaited<ReturnType<typeof findCandidates>>[number]
type ProcessProject = NonNullable<Awaited<ReturnType<typeof findProject>>>
type ProcessOwner = NonNullable<ProcessProject["user"]>
type IssuedCardRow = Parameters<typeof markIssued>[0]

interface ProcessContext {
	admin: { email: string | null; id: string }
	/** Every grant already recorded elsewhere, so a lost response in this chunk cannot claim one of them. */
	claimedGrants: Set<string>
	cutoff: Date
	isVerified(userId: string): Promise<boolean>
	now: Date
	request: { ip: string | null; userAgent: string | null }
	titles: Map<string, string>
}

/** Everything one payment needs once the row has passed its checks. */
interface PaymentAttempt {
	amountCents: number
	candidate: CandidateRow
	owner: ProcessOwner
	project: ProcessProject
	purpose: string
}

interface PayableCard {
	amountCents: number
	kind: "pay"
}

interface SkippedCard {
	kind: "skip"
	reason: string
}

type Eligibility = PayableCard | SkippedCard

function hcbStatusOf(err: unknown): number | null {
	if (!(err instanceof HttpError) || !isRecord(err.details)) return null
	const status = err.details.hcbStatus
	return typeof status === "number" ? status : null
}

function identityVerifiedCheck(): (userId: string) => Promise<boolean> {
	const verified = new Map<string, Promise<boolean>>()
	return userId => {
		const cached = verified.get(userId)
		if (cached) return cached
		const pending = isIdentityVerified(userId)
		verified.set(userId, pending)
		return pending
	}
}

/**
 * Process the next chunk of a batch.
 *
 * A row is claimed with a compare-and-set before HCB is called, so two requests cannot both pay it. A failed create is never retried in place: the reconciliation below either finds the grant HCB made or leaves the row for a human.
 */
export async function processCardGrantBatch(input: ProcessGrantCardBatchInput): Promise<ProcessGrantCardBatchResult> {
	if (!isHcbConfigured()) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")

	const batch = await db.orm.public.HcbGrantCardBatch.whereUnique({ id: input.batchId }).first()
	if (!batch) throw new HttpError("NOT_FOUND", "Grant card batch not found")

	const limit = Math.min(Math.max(input.limit ?? GRANT_CARD_CHUNK_SIZE, 1), 20)
	const now = new Date()
	const cutoff = new Date(now.getTime() - ABANDONED_CARD_ATTEMPT_MS)
	const candidates = await findCandidates(input.batchId, cutoff, limit)

	const { ip, userAgent } = await requestInfo()
	const outcomes: GrantCardOutcome[] = []
	const claimedGrants = await claimedGrantIds()
	const context: ProcessContext = {
		admin: input.admin,
		claimedGrants,
		cutoff,
		isVerified: identityVerifiedCheck(),
		now,
		request: { ip, userAgent },
		titles: new Map(),
	}

	for (const candidate of candidates) {
		const outcome = await processCandidate(candidate, context)
		if (outcome) outcomes.push(outcome)
	}

	for (const outcome of outcomes) outcome.title = context.titles.get(outcome.projectId) ?? outcome.title

	const summary = await refreshBatch(input.batchId)
	return { batch: summary, outcomes, remaining: await remainingCount(input.batchId) }
}

/** Returns the row's outcome, or null when another request claimed the row first and this one leaves it alone. */
async function processCandidate(candidate: CandidateRow, context: ProcessContext): Promise<GrantCardOutcome | null> {
	if (!(await claimCandidate(candidate, context))) return null

	const project = await findProject(candidate.themeProjectId)
	if (!project || project.deletedAt || !project.user) return skipCandidate(candidate, "Project no longer exists")
	context.titles.set(project.id, project.title)

	const eligibility = await checkEligibility(candidate, project, project.user, context)
	if (eligibility.kind === "skip") return skipCandidate(candidate, eligibility.reason)

	// The purpose the batch recorded, so a retry looks for the card that was really sent. A row from before the purpose named the project has none, and keeps the bare line it was sent with.
	const attempt: PaymentAttempt = {
		amountCents: eligibility.amountCents,
		candidate,
		owner: project.user,
		project,
		purpose: candidate.purpose ?? grantCardPurpose(),
	}
	return issueCandidate(attempt, context)
}

async function claimCandidate(candidate: CandidateRow, context: ProcessContext): Promise<boolean> {
	const claimed = await db.orm.public.HcbGrantCard.where({
		id: candidate.id,
		status: HcbGrantCardStatus.PENDING,
	})
		.where(row => or(row.claimedAt.isNull(), row.claimedAt.lt(formatDbTimestamp(context.cutoff))))
		.updateAndCount({ claimedAt: formatDbTimestamp(context.now) })
	return claimed === 1
}

async function skipCandidate(candidate: CandidateRow, reason: string): Promise<GrantCardOutcome> {
	await markSkipped(candidate.id, reason)
	return toOutcome(candidate, HcbGrantCardStatus.SKIPPED, reason, null)
}

/** The checks that decide whether a claimed row is still payable, in the order they have always run. */
async function checkEligibility(
	candidate: CandidateRow,
	project: ProcessProject,
	owner: ProcessOwner,
	context: ProcessContext,
): Promise<Eligibility> {
	const blocked = unpayableReason(project, owner) ?? (await paidElsewhereReason(project))
	if (blocked !== null) return { kind: "skip", reason: blocked }

	const amount = await payableAmount(candidate, project)
	if (amount.kind === "skip") return amount
	if (!(await context.isVerified(project.userId))) return { kind: "skip", reason: "Maker's identity is not verified" }
	return amount
}

/** Why the project may not be paid, from the checks that read nothing but the rows already loaded, or null. */
function unpayableReason(project: ProcessProject, owner: ProcessOwner): string | null {
	if (project.designStatus !== PhaseStatus.approved) return "Design is no longer approved"
	if (!project.grantUsd) return "Project has no approved grant"
	return payoutBlockReason(owner)
}

/** A project already paid by a top-up, a returned card, or a live CSV export. */
async function paidElsewhereReason(project: ProcessProject): Promise<string | null> {
	// Either mark, the same as the preview and the un-approval path: a top-up HCB answered for but whose audit write then failed carries only its transaction id, and it is still money that moved.
	const paid = await db.orm.public.HcbGrantTopUp.where({
		phase: Phase.DESIGN,
		themeProjectId: project.id,
	})
		.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
		.first()
	if (paid) return "Already paid by HCB top-up"

	// A card the maker handed back means the project has already been paid once. Reissuing it is an admin decision, never something a batch does on its own.
	const returnedCard = await db.orm.public.HcbGrantCard.where({
		phase: Phase.DESIGN,
		status: HcbGrantCardStatus.RETURNED,
		themeProjectId: project.id,
	}).first()
	if (returnedCard) return "Already paid: the maker returned an earlier card grant"

	// A project in a live CSV export is already claimed for payment, even though that table is not the one this
	// batch's unique index covers. Checking it before the create is what keeps a batch and an export from paying
	// the same project when both were previewed a moment apart.
	const exported = await db.orm.public.HcbCardGrantExportRow.where({ themeProjectId: project.id })
		.where(row => row.supersededAt.isNull())
		.first()
	if (exported) return "Already in an HCB CSV import"
	return null
}

/** The amount this row can still be paid, after the same netting the preview did, or the reason it no longer matches. */
async function payableAmount(candidate: CandidateRow, project: ProcessProject): Promise<Eligibility> {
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
		return { kind: "skip", reason }
	}
	return { amountCents, kind: "pay" }
}

async function issueCandidate(attempt: PaymentAttempt, context: ProcessContext): Promise<GrantCardOutcome> {
	// A row that was claimed earlier is a previous attempt, not a fresh one. It may have committed at HCB and lost
	// its response, so find out before sending again. Only an attempt known to be absent may proceed to create.
	if (attempt.candidate.claimedAt !== null) {
		const earlier = await reconcileEarlierAttempt(attempt, attempt.candidate.claimedAt, context)
		if (earlier) return earlier
	}
	return createGrant(attempt, context)
}

/** An outcome when the earlier attempt settled the row, or null when it is absent and the row may be created again. */
async function reconcileEarlierAttempt(
	attempt: PaymentAttempt,
	claimedAt: string,
	context: ProcessContext,
): Promise<GrantCardOutcome | null> {
	const { candidate } = attempt
	const previous = await listOrganizationCardGrants().catch(() => null)
	if (!previous) {
		const reason = "The earlier attempt could not be checked against HCB"
		await markAmbiguous(candidate.id, reason)
		return toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, reason, null)
	}
	const reconciled = reconcileCardGrantIssue(
		previous,
		{
			amountCents: attempt.amountCents,
			attemptedAt: parseDbTimestamp(claimedAt),
			email: attempt.owner.email,
			purpose: attempt.purpose,
		},
		context.claimedGrants,
	)
	if (reconciled.kind === "landed") {
		const grant = previous.kind === "listed" ? previous.rows.find(row => row.id === reconciled.grantId) : undefined
		if (grant) {
			await markIssued(
				issuedCardRow(attempt),
				{ cardId: grant.cardId, id: grant.id, status: grant.status },
				context.admin,
				context.request,
			)
			await notifyFundingIssued({
				amountCents: attempt.amountCents,
				phase: attempt.candidate.phase,
				themeProjectId: attempt.project.id,
			})
			context.claimedGrants.add(bareGrantId(grant.id))
			return toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id)
		}
	}
	if (reconciled.kind === "ambiguous") {
		const reason = "The earlier attempt may have created a grant. Check HCB before retrying"
		await markAmbiguous(candidate.id, reason)
		return toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, reason, null)
	}
	return null
}

/** Creates the card at HCB, and checks what came back before recording it as issued. */
async function createGrant(attempt: PaymentAttempt, context: ProcessContext): Promise<GrantCardOutcome> {
	const { candidate, owner, project, purpose } = attempt
	try {
		const grant = await createCardGrant({
			amountCents: attempt.amountCents,
			email: owner.email,
			instructions: grantCardInstructions(project.title, project.id, configuredOrigin()),
			inviteMessage: GRANT_CARD_INVITE_MESSAGE,
			purpose,
		})
		const responseEmail = grant.email?.trim().toLowerCase()
		const wrongAmount = grant.amountCents !== attempt.amountCents
		if (wrongAmount || !responseEmail || responseEmail !== owner.email.trim().toLowerCase()) {
			// The money has moved. Cancel it if HCB will let us, and never let this look like a clean issue. The grant id
			// stays in the reason so a cancel HCB refused is still findable after the page is reloaded.
			await cancelCardGrant(grant.id).catch(err =>
				console.error(`[grant-card] cancel of mis-issued grant ${grant.id} failed:`, err),
			)
			const reason = wrongAmount
				? `HCB issued grant ${grant.id} for ${formatUsd(grant.amountCents / 100)} instead of ${formatUsd(attempt.amountCents / 100)}. Check it on HCB before retrying`
				: `HCB reported a different owner for grant ${grant.id}. Cancel it on HCB and check before retrying`
			await markAmbiguous(candidate.id, reason)
			return toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, reason, grant.id)
		}

		await markIssued(
			issuedCardRow(attempt),
			{ cardId: grant.cardId, id: grant.id, status: grant.status },
			context.admin,
			context.request,
		)
		await notifyFundingIssued({
			amountCents: attempt.amountCents,
			phase: attempt.candidate.phase,
			themeProjectId: attempt.project.id,
		})
		return toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id)
	} catch (err) {
		return recoverFailedCreate(attempt, err, context)
	}
}

/** Works out what a create that threw left behind at HCB, before deciding whether a retry is safe. */
async function recoverFailedCreate(
	attempt: PaymentAttempt,
	err: unknown,
	context: ProcessContext,
): Promise<GrantCardOutcome> {
	const { candidate } = attempt
	const status = hcbStatusOf(err)
	const message = messageOf(err)
	// A 4xx is HCB refusing the request, not losing its answer. A 5xx, timeout or network failure can have committed.
	if (status !== null && status >= 400 && status < 500) {
		await markFailed(candidate.id, message)
		return toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null)
	}

	// Ask HCB what the attempt left behind before deciding whether a retry is safe.
	const list = await listOrganizationCardGrants().catch(() => null)
	if (!list) {
		await markAmbiguous(candidate.id, `${message}. HCB could not be read afterwards`)
		return toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null)
	}
	const reconciled = reconcileCardGrantIssue(
		list,
		{
			amountCents: attempt.amountCents,
			attemptedAt: parseDbTimestamp(candidate.claimedAt ?? candidate.createdAt),
			email: attempt.owner.email,
			purpose: attempt.purpose,
		},
		context.claimedGrants,
	)
	if (reconciled.kind === "landed") {
		const grant = list.kind === "listed" ? list.rows.find(row => row.id === reconciled.grantId) : undefined
		if (grant) {
			await markIssued(
				issuedCardRow(attempt),
				{ cardId: grant.cardId, id: grant.id, status: grant.status },
				context.admin,
				context.request,
			)
			await notifyFundingIssued({
				amountCents: attempt.amountCents,
				phase: attempt.candidate.phase,
				themeProjectId: attempt.project.id,
			})
			context.claimedGrants.add(bareGrantId(grant.id))
			return toOutcome(candidate, HcbGrantCardStatus.ISSUED, null, grant.id)
		}
	}
	if (reconciled.kind === "absent") {
		await markFailed(candidate.id, `${message}. No matching grant landed`)
		return toOutcome(candidate, HcbGrantCardStatus.FAILED, message, null)
	}
	await markAmbiguous(candidate.id, `${message}. Check the grant on HCB before retrying`)
	return toOutcome(candidate, HcbGrantCardStatus.AMBIGUOUS, message, null)
}

const issuedCardRow = (attempt: PaymentAttempt): IssuedCardRow => ({
	amountCents: attempt.amountCents,
	batchId: attempt.candidate.batchId,
	id: attempt.candidate.id,
	projectId: attempt.project.id,
	purpose: attempt.purpose,
})

async function remainingCount(batchId: string): Promise<number> {
	const { count } = await db.orm.public.HcbGrantCard.where({
		batchId,
		status: HcbGrantCardStatus.PENDING,
	}).aggregate(a => ({ count: a.count() }))
	return count
}
