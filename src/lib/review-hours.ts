import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { AuditAction, logAudit } from "@/lib/audit"
import { getTierOrThrow, isTierId } from "@/lib/config/tiers"
import { lockUserCredit, reconcileGrant } from "@/lib/currency"
import { displayName } from "@/lib/display-name"
import { CoinBucket, LedgerKind, Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { buildCoinsFor, type CoinSplit, designCoinsFor, getHoursBreakdown, type HoursBreakdown } from "@/lib/hours"
import { decisionRecordings } from "@/lib/hours-decision"
import { hackatimeCeilingHours, sessionCeilingHours } from "@/lib/hours-rollup"
import { round2 } from "@/lib/money"
import { STATUS_FOR_RESULT, statusFor } from "@/lib/phase"
import { ensurePrinterAward } from "@/lib/printer"
import db from "@/lib/prisma8"
import {
	assertHackatimeCurrent,
	designGrantFor,
	fundedHoursFor,
	stepTierForHours,
} from "@/lib/review-finalize-computation"
import { assertKeptGrantTerms } from "@/lib/review-finalize-credit"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The whole-project deflation a hand-in starts from: the phase's latest decision, when it deflated the whole project and no journal entry has been written since. Null otherwise, and the reviewer starts from the raw claim.
 */
/** What a link counts now, or null when it has never synced, so that none of its time later reads as new. */
function claimedAtReviewOf(
	id: string,
	links: readonly { cachedSeconds: number | null; id: string }[],
	breakdown: { hackatimeLinks: readonly { claimedSeconds: number; id: string }[] } | null,
): number | null {
	if ((links.find(link => link.id === id)?.cachedSeconds ?? null) === null) return null
	const counted = breakdown?.hackatimeLinks.find(link => link.id === id)?.claimedSeconds
	return counted === undefined ? null : Math.round(counted)
}

/** Rounding a link's seconds to the hours a reviewer sends can lift it by up to this, which is not a raise. */
const ROUNDING_HOURS = 0.01

/**
 * Hackatime hours tracked since an approval that recorded no figure per link (one made before `settleHackatimeLinks`): what its links count now past the total it froze. Links the reviewer is setting now are their own figure, so they are left out.
 */
function hoursSinceApproval(
	before: HoursBreakdown,
	frozenHackatimeHours: number | null,
	links: readonly { claimedSecondsAtReview: number | null; hoursApproved: number | null; id: string }[],
	adjusted: readonly string[],
): number {
	if (frozenHackatimeHours === null) return 0
	const unrecorded = new Set(
		links
			.filter(
				link => link.hoursApproved === null && link.claimedSecondsAtReview === null && !adjusted.includes(link.id),
			)
			.map(link => link.id),
	)
	const seconds = before.hackatimeLinks
		.filter(link => unrecorded.has(link.id))
		.reduce((sum, link) => sum + link.claimedSeconds, 0)
	return Math.min(seconds / 3600, Math.max(0, before.hackatimeHours - frozenHackatimeHours))
}

export async function carriedProjectDeflation(
	themeProjectId: string,
	phase: Phase,
	sessions: readonly { createdAt: string }[],
): Promise<{ hours: number; note: string } | null> {
	const last = await db.orm.public.SubmissionReview.where(review =>
		review.submission.some(submission => and(submission.themeProjectId.eq(themeProjectId), submission.phase.eq(phase))),
	)
		.orderBy(review => review.createdAt.desc())
		.select("createdAt", "deflationReason", "projectHours")
		.first()
	if (last?.projectHours === null || last?.projectHours === undefined) return null
	const decidedAt = parseDbTimestamp(last.createdAt)
	if (sessions.some(session => parseDbTimestamp(session.createdAt) > decidedAt)) return null
	return { hours: last.projectHours, note: last.deflationReason ?? "" }
}

/**
 * Whose name and email an adjusted approval's account and row carry: the actor's when they approved it, else the approving reviewer's, so a T2 admin re-deflating it does not become its T1 reviewer.
 */
export async function approvalSigner(
	review: { reviewerEmail: string | null; reviewerId: string | null; reviewerName: string | null } | null | undefined,
	actor: { email: string | null; id: string },
	actorName: string,
): Promise<{ email: string | null; name: string }> {
	if (!review || review.reviewerId === actor.id) return { email: actor.email, name: actorName }
	const approver = review.reviewerId
		? await db.orm.public.User.whereUnique({ id: review.reviewerId }).select("displayName", "name").first()
		: null
	return { email: review.reviewerEmail, name: displayName(approver, review.reviewerName ?? "Reviewer") }
}

export interface HoursAdjustment {
	comments: string | null
	hoursApproved: number
	id: string
}

/** A linked Hackatime project's new counted hours on a standing approval. */
export interface HackatimeAdjustment {
	hoursApproved: number
	id: string
}

/** A whole-project deflation's new time and account (see `SubmissionReview.projectHours`). */
export interface ProjectAdjustment {
	hours: number
	note: string
}

/**
 * Change a standing decision's deflation without changing the decision: what journal entries and Hackatime projects count as, the whole-project time, or which of the two it uses.
 *
 * The decision stays and the maker is not messaged. An approval is re-paid at the new total: only the frozen hours, the coins and the ledger move, reconciled to the new target the same way an approval is, so nothing is paid twice. Hackatime time tracked since the approval was not reviewed, so it is not paid here, and a change that only cuts never raises the total. A return or rejection moves no money; its times are what the next review of the phase starts from. Open to the decision's own reviewer, and to a T2 admin (`asT2`), until T2 sends an approval on. `project` switches the mode: a time and account deflate the whole project, null goes back to the entries' total, and leaving it out keeps the mode. Any other hours override (one set by hand because Hackatime could not be read) is replaced: by the project's time, or by the entries' total. A design held for T2 whose new total falls below its tier's funded hours steps down to the tier and grant those hours earn, as `finalizeReview` steps it, and back up to the chosen tier if they are raised again. One already paid is refused, because its grant may be out.
 */
export async function adjustDecidedHours(
	submissionId: string,
	reviewer: { email: string | null; id: string },
	adjustments: readonly HoursAdjustment[],
	options: {
		asT2?: boolean
		canExceedClaim: boolean
		hackatime?: readonly HackatimeAdjustment[]
		project?: ProjectAdjustment | null
	},
): Promise<{
	approvedHours: number | null
	held: boolean
	phase: Phase
	result: ReviewResult
	themeProjectId: string
	unrecovered: number
}> {
	const { project } = options
	const hackatime = options.hackatime ?? []
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("reviews", reviews => reviews.where({ invalidated: false }).orderBy(review => review.createdAt.desc()))
		.include("themeProject", proj => proj.select("buildStatus", "designStatus", "id", "requestedTier", "userId"))
		.first()
	const owner = submission?.themeProject
	if (!submission || !owner) throw new HttpError("NOT_FOUND", "Submission not found")
	if (owner.userId === reviewer.id) throw new HttpError("FORBIDDEN", "You cannot approve hours on your own work")
	const { phase, themeProjectId } = submission
	const [standing] = submission.reviews
	const result = submission.resolvedResult
	if (!result || !standing || standing.result !== result)
		throw new HttpError("CONFLICT", "This ship has no decision to adjust")
	const approving = result === ReviewResult.APPROVED
	if (standing.reviewerId !== reviewer.id && !options.asT2)
		throw new HttpError("FORBIDDEN", "Only the reviewer who decided can adjust its hours")
	if (standing.unifiedApprovedAt) throw new HttpError("CONFLICT", "This approval has already been sent on at T2")
	// After this change: the time the project counts as when it is deflated as a whole, or null for the entries' total.
	const projectHours = project === undefined ? standing.projectHours : (project?.hours ?? null)
	const latest = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
		.orderBy(row => row.createdAt.desc())
		.select("id")
		.first()
	if (latest?.id !== submissionId) throw new HttpError("CONFLICT", "The maker has handed in again since this decision")

	const ids = adjustments.map(adjustment => adjustment.id)
	const nowText = formatDbTimestamp(new Date())
	// Lapse is asked before the transaction, never inside it.
	const recordings = await decisionRecordings(themeProjectId, phase, { reuse: true })
	const outcome = await db.transaction(async tx => {
		await lockUserCredit(tx, owner.userId)

		// Under the lock: an un-approval, a take-back or T2 that committed since the read above must win.
		const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("buildStatus", "designStatus")
			.first()
		const status = fresh ? statusFor(fresh, phase) : null
		// An approval the console held for T2 has not been applied yet. Its hours can still change, and the adjusted numbers are what T2 then applies; nothing is paid here, so the ledger is left alone.
		const held = approving && status === PhaseStatus.in_review
		if (!fresh || (status !== STATUS_FOR_RESULT[result] && !held))
			throw new HttpError("CONFLICT", "The project has moved on since this decision")
		const review = await tx.orm.public.SubmissionReview.whereUnique({ id: standing.id }).first()
		if (!review || review.invalidated || review.unifiedApprovedAt)
			throw new HttpError("CONFLICT", "This decision has changed since the page loaded")

		const sessions =
			ids.length === 0
				? []
				: await tx.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
						.where(session => session.id.in(ids))
						.select("hoursApproved", "hoursClaimed", "id")
						.all()
		if (sessions.length !== new Set(ids).size) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
		// The same ceiling the hours route draws: cutting or restating is a reviewer's call, paying above the claim is MANAGE_CREDIT's.
		if (!options.canExceedClaim) {
			const ceilings = new Map(sessions.map(row => [row.id, sessionCeilingHours(row)]))
			if (adjustments.some(adjustment => adjustment.hoursApproved > (ceilings.get(adjustment.id) ?? 0)))
				throw new HttpError("FORBIDDEN", "Approving more hours than were logged requires the MANAGE_CREDIT permission")
		}
		for (const adjustment of adjustments)
			await tx.orm.public.WorkSession.where({ id: adjustment.id }).updateFirst({
				hoursApproved: adjustment.hoursApproved,
				reviewComments: adjustment.comments,
				reviewedAt: nowText,
				reviewedById: reviewer.id,
			})

		// Hackatime links the same way, under the same ceiling the pending screen draws: tracked seconds, rounded up to the two decimals an approval carries, or what the link already stood at.
		const linkIds = hackatime.map(link => link.id)
		const phaseLinks = await tx.orm.public.HackatimeLink.where({ phase, themeProjectId })
			.select("cachedSeconds", "claimedSecondsAtReview", "hoursApproved", "id")
			.all()
		const links = phaseLinks.filter(link => linkIds.includes(link.id))
		if (links.length !== new Set(linkIds).size)
			throw new HttpError("NOT_FOUND", "One of those Hackatime projects is no longer linked")
		if (!options.canExceedClaim) {
			// On an approval that is what the link had when it was approved: time tracked since has not been reviewed.
			const ceilings = new Map(
				links.map(row => [
					row.id,
					hackatimeCeilingHours({
						cachedSeconds: (approving ? row.claimedSecondsAtReview : null) ?? row.cachedSeconds,
						hoursApproved: row.hoursApproved,
					}),
				]),
			)
			if (hackatime.some(link => link.hoursApproved > (ceilings.get(link.id) ?? 0)))
				throw new HttpError("FORBIDDEN", "Approving more hours than were logged requires the MANAGE_CREDIT permission")
		}
		// Read before the writes: what each link counts as its hours are set (see `claimedSecondsAtReview`).
		const reading = { asDecided: approving, client: tx, recordings }
		const before = await getHoursBreakdown(themeProjectId, phase, reading)
		for (const link of hackatime)
			await tx.orm.public.HackatimeLink.where({ id: link.id }).updateFirst({
				claimedSecondsAtReview: claimedAtReviewOf(link.id, links, before),
				hoursApproved: link.hoursApproved,
				reviewedAt: nowText,
				reviewedById: reviewer.id,
			})

		const breakdown = await getHoursBreakdown(themeProjectId, phase, reading)
		const sinceApproval = approving ? hoursSinceApproval(before, review.frozenHackatimeHours, phaseLinks, linkIds) : 0
		const computedTotal = round2(breakdown.computedTotal - sinceApproval)
		// The decision route's ceiling for an override: up to what was logged, or what this decision already stood at.
		if (
			project
			&& !options.canExceedClaim
			&& project.hours > Math.max(computedTotal, review.projectHours ?? review.hoursOverride ?? 0)
		)
			throw new HttpError("FORBIDDEN", "Approving more hours than were logged requires the MANAGE_CREDIT permission")
		// A whole-project time and its account, or none when the deflation goes back to the entries. On an approval the time is its hours override, and one set by hand goes with any change, or it would go on standing over the new total.
		const mode =
			project === undefined
				? review.projectHours === null
					? { hoursOverride: null }
					: {}
				: {
						deflationReason: project?.note ?? null,
						hoursOverride: approving ? projectHours : null,
						projectHours,
					}
		// A return or rejection pays nothing: the times are only what the next review starts from.
		if (!approving) {
			if (project !== undefined) await tx.orm.public.SubmissionReview.where({ id: review.id }).updateFirst(mode)
			return { approvedHours: null, before: null, held: false, tier: null, unrecovered: 0 }
		}

		assertHackatimeCurrent({ hoursOverride: projectHours }, approving, breakdown)
		const counted = new Map(
			before.hackatimeLinks.map(link => [link.id, (link.approvedSeconds ?? link.claimedSeconds) / 3600]),
		)
		const standingHours = new Map(sessions.map(row => [row.id, row.hoursApproved ?? row.hoursClaimed]))
		const raises =
			project !== undefined
			|| adjustments.some(entry => entry.hoursApproved > (standingHours.get(entry.id) ?? 0))
			|| hackatime.some(link => link.hoursApproved > (counted.get(link.id) ?? 0) + ROUNDING_HOURS)
		const entriesTotal =
			raises || review.frozenApprovedHours === null
				? computedTotal
				: Math.min(computedTotal, review.frozenApprovedHours)
		const approvedHours = projectHours ?? entriesTotal
		let coins: CoinSplit
		let terms: { frozenFundingHours?: number; frozenGrantUsd?: number | null; frozenTier?: number } = {}
		if (phase === Phase.DESIGN && held) {
			const chosen = [review.tierOverride, owner.requestedTier, review.frozenTier].find(isTierId)
			if (!chosen) throw new HttpError("CONFLICT", "This approval has no tier to pay against")
			const grantUsd = designGrantFor(review, submission, chosen)
			const stepped = stepTierForHours(
				review,
				phase,
				approving,
				{ grantUsd, tier: chosen, tierDef: getTierOrThrow(chosen) },
				approvedHours,
			)
			const keptFundedHours = await assertKeptGrantTerms(tx, themeProjectId, stepped)
			const fundedHours = Math.max(fundedHoursFor(stepped), keptFundedHours)
			const tier = stepped.tier ?? chosen
			coins = designCoinsFor(tier, approvedHours, { fundedHours })
			terms = { frozenFundingHours: fundedHours, frozenGrantUsd: stepped.grantUsd, frozenTier: tier }
		} else if (phase === Phase.DESIGN) {
			const tier = review.frozenTier
			if (!tier || !isTierId(tier)) throw new HttpError("CONFLICT", "This approval has no tier to pay against")
			// The block the approval was measured against. Without it there is no way to tell which hours the grant already bought, and guessing pays them twice.
			if (review.frozenFundingHours === null)
				throw new HttpError("CONFLICT", "This approval doesn't record its funded hours. Take the decision back instead")
			const fundedHours = review.frozenFundingHours
			if (fundedHours > 0 && approvedHours < fundedHours)
				throw new HttpError(
					"VALIDATION_FAILED",
					`Tier ${tier}'s grant funds ${fundedHours} hours and this would approve ${approvedHours}h. Take the decision back to change the tier`,
				)
			coins = designCoinsFor(tier, approvedHours, { fundedHours })
		} else coins = buildCoinsFor(approvedHours)

		await tx.orm.public.SubmissionReview.where({ id: review.id }).updateFirst({
			...mode,
			...terms,
			frozenApprovedHours: approvedHours,
			frozenBankedCoins: coins.banked,
			frozenEntryCount: breakdown.journalEntryCount,
			frozenHackatimeHours: round2(breakdown.hackatimeHours - sinceApproval),
			frozenJournalHours: breakdown.journalHours,
			frozenSpendableCoins: coins.spendable,
			frozenTimelapseSeconds: breakdown.timelapseSeconds,
		})
		// A held approval has no project figures or credit to move yet: the review's frozen values are the whole record until T2 applies them.
		let unrecovered = 0
		if (!held) {
			await tx.orm.public.ThemeProject.where({ id: themeProjectId }).updateFirst(
				phase === Phase.DESIGN
					? {
							designApprovedHours: approvedHours,
							designBankedCoins: coins.banked,
							designSpendableCoins: coins.spendable,
						}
					: { approvedHours, buildCoins: coins.spendable },
			)

			const note = `Hours adjusted after approval: ${approvedHours}h`
			const [bankedKind, spendableKind] =
				phase === Phase.DESIGN
					? [LedgerKind.DESIGN_BANKED_HOURS, LedgerKind.DESIGN_EXCESS_HOURS]
					: [LedgerKind.BUILD_BANKED_HOURS, LedgerKind.BUILD_HOURS]
			const banked = await reconcileGrant(tx, {
				bucket: CoinBucket.BANKED,
				createdById: reviewer.id,
				kind: bankedKind,
				note,
				target: coins.banked,
				themeProjectId,
				userId: owner.userId,
			})
			const spendable = await reconcileGrant(tx, {
				createdById: reviewer.id,
				kind: spendableKind,
				note,
				target: coins.spendable,
				themeProjectId,
				userId: owner.userId,
			})
			await ensurePrinterAward(tx, owner.userId)
			unrecovered = banked.unrecovered + spendable.unrecovered
		}

		return {
			approvedHours,
			before: review.frozenApprovedHours,
			held,
			tier: terms.frozenTier ?? review.frozenTier,
			unrecovered,
		}
	})

	await logAudit({
		action: AuditAction.REVIEW_APPROVE_HOURS,
		actorEmail: reviewer.email,
		actorId: reviewer.id,
		metadata: {
			...(approving ? { adjustedAfterApproval: true } : { adjustedAfterDecision: result }),
			after: outcome.approvedHours,
			before: outcome.before,
			entries: ids,
			hackatime: hackatime.map(link => link.id),
			heldForT2: outcome.held,
			phase,
			...(project === undefined ? {} : { projectHours }),
			...(standing.hoursOverride !== null && standing.projectHours === null
				? { replacedOverride: standing.hoursOverride }
				: {}),
			submissionId,
			tier: outcome.tier,
			unrecoveredCoins: outcome.unrecovered,
		},
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})

	return {
		approvedHours: outcome.approvedHours,
		held: outcome.held,
		phase,
		result,
		themeProjectId,
		unrecovered: outcome.unrecovered,
	}
}
