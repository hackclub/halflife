import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { AuditAction, logAudit } from "@/lib/audit"
import { lockUserCredit, reconcileGrant } from "@/lib/currency"
import { CoinBucket, HcbGrantCardStatus, LedgerKind, Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { ABANDONED_CARD_ATTEMPT_MS } from "@/lib/grant-card-state"
import { phaseStatusUpdate, statusFor } from "@/lib/phase"
import db, { type DbOrTx } from "@/lib/prisma8"
import { claimSubmission } from "@/lib/review-claims"
import { extensionUpdate } from "@/lib/review-extension"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/** How long a row with no error is trusted as a live request rather than a crash. */
const ABANDONED_ATTEMPT_MS = 10 * 60_000

interface ReversalOptions {
	/**
	 * An admin override for a design whose grant has already gone out. Either way the coins are taken back and the tier, grant figure and funded mark stay on the project, so the re-approval can be held to the grant the maker still has (see `assertKeptGrantTerms`).
	 *
	 * `keep` leaves the grant with the maker until the design is approved again. Re-approval cannot pay it twice: every send path refuses a project that already holds a live card grant or a sent top-up.
	 *
	 * `cancel` is the first half of cancelling it: it refuses, under the same lock as the reversal, a grant this app cannot cancel (a sent top-up, a live CSV row, a card with no HCB id). The caller cancels the cards once this commits.
	 */
	grant?: "keep" | "cancel"
	grantExtension?: boolean
}

/**
 * Reverse an approval.
 *
 * Because credit is reconciled to a target, undoing is the same call with `target: 0` – there is no separate reversal code path, so there is no separate reversal code path to get wrong.
 *
 * The reversal takes what the maker still has, and only that. A grant they have already spent cannot be taken back, and a negative balance is a state the shop, the admin adjustment route and every display refuse to create – so the pot stops at zero, the row's own note says how much could not be taken, and the audit row says the same. The alternative, refusing the un-approval, would leave a wrongly approved design standing with its grant and its tier, which is the thing this exists to undo.
 *
 * `grantExtension` is opt-in because the admin reversal it serves asks the maker to act (the override route notifies them), whereas Ari's own revert calls this on its way back to `in_review` – a state the maker never holds, and one where re-opening their week would be time nobody asked for.
 */
export async function unapprovePhase(
	themeProjectId: string,
	phase: Phase,
	adminId: string | null,
	adminEmail: string | null,
	reason: string,
	options: ReversalOptions = {},
): Promise<void> {
	const unrecovered = await db.transaction(tx =>
		unapproveInTransaction(tx, themeProjectId, phase, adminId, reason, options),
	)
	await auditUnapprove(themeProjectId, phase, adminId, adminEmail, reason, unrecovered)
}

/** Bring a rejected phase back into play. Rejection is not terminal forever. `grantExtension` is opt-in for the same reason as `unapprovePhase`: Ari's revert is transient and does not ask the maker for anything. */
export async function reopenPhase(
	themeProjectId: string,
	phase: Phase,
	adminId: string | null,
	adminEmail: string | null,
	reason: string,
	options: ReversalOptions = {},
): Promise<void> {
	await db.transaction(tx => reopenInTransaction(tx, themeProjectId, phase, reason, options))
	await auditReopen(themeProjectId, phase, adminId, adminEmail, reason)
}

/**
 * The un-approval itself, on the handle it is given, so a caller can run it inside its own transaction. Returns the coins the reversal could not take back. Every conflict throws, so a caller's transaction rolls back with it.
 */
export async function unapproveInTransaction(
	tx: DbOrTx,
	themeProjectId: string,
	phase: Phase,
	adminId: string | null,
	reason: string,
	options: ReversalOptions,
): Promise<number> {
	const project = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).first()
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	const status = statusFor(project, phase)
	if (status !== PhaseStatus.approved) throw new HttpError("CONFLICT", "That phase is not approved")

	await lockUserCredit(tx, project.userId)

	// Re-read under the lock: the fast check above ran against a read taken before it, and a decision or re-approval can have committed since.
	const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.select("buildStatus", "designStatus")
		.first()
	if (!fresh || statusFor(fresh, phase) !== PhaseStatus.approved)
		throw new HttpError("CONFLICT", "That phase is no longer approved")

	// A build is only approved, and only paid, on top of an approved design. Un-approving the design under a build that is still in review or approved would leave that build for an un-approved design, so the build has to be taken back first.
	if (
		phase === Phase.DESIGN
		&& (fresh.buildStatus === PhaseStatus.approved || fresh.buildStatus === PhaseStatus.in_review)
	)
		throw new HttpError("CONFLICT", "Take the build back before un-approving the design")

	// A grant send holds no credit lock while HCB is called, so a design un-approval must not race it: the money would be sent for an approval that no longer stands, and the sent row would block a later send. `sendGrant` marks the row errored before it throws, which is what lets this same check pass on the retry after the window.
	if (phase === Phase.DESIGN) {
		const inFlight = await tx.orm.public.HcbGrantTopUp.where({
			error: null,
			phase: Phase.DESIGN,
			sentAt: null,
			themeProjectId,
			userId: project.userId,
		})
			.where(topUp => topUp.createdAt.gt(formatDbTimestamp(new Date(Date.now() - ABANDONED_ATTEMPT_MS))))
			.select("id")
			.first()
		if (inFlight)
			throw new HttpError(
				"CONFLICT",
				"A grant send is in flight for this design. Wait for it to finish before un-approving",
			)

		// A card the batch has claimed and is issuing right now. Un-approving under it would leave a card issued for a design that no longer stands. A claim older than the window is an abandoned attempt, which the batch reconciles before it retries.
		const issuing = await tx.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			status: HcbGrantCardStatus.PENDING,
			themeProjectId,
		})
			.where(card => card.claimedAt.gt(formatDbTimestamp(new Date(Date.now() - ABANDONED_CARD_ATTEMPT_MS))))
			.select("id")
			.first()
		if (issuing)
			throw new HttpError(
				"CONFLICT",
				"A card grant is being issued for this design. Wait for the batch to finish before un-approving",
			)

		// A card grant is money that has already moved.
		const cardGrant = await tx.orm.public.HcbGrantCard.where({
			phase: Phase.DESIGN,
			themeProjectId,
		})
			.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
			.select("hcbCardGrantId", "id")
			.first()
		// A sent top-up is money that has moved, and a live CSV row is a card the org may already have created from the file.
		// Either mark, for the same reason the card batch reads both: a payment HCB answered for is money that moved, even if marking it sent failed afterwards.
		const paidTopUp = await tx.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
			.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
			.select("id")
			.first()
		const liveExport = await tx.orm.public.HcbCardGrantExportRow.where({ themeProjectId })
			.where(row => row.supersededAt.isNull())
			.select("id")
			.first()

		// Without a grant option, any of them would leave the maker funded for a design that no longer stands, so the admin has to choose what happens to the grant.
		if (!options.grant) {
			if (cardGrant)
				throw new HttpError(
					"CONFLICT",
					"A card grant has already been issued for this design. Un-approve and keep or cancel the grant instead",
				)
			if (paidTopUp)
				throw new HttpError(
					"CONFLICT",
					"A top-up has already been sent for this design. Un-approve and keep the grant instead",
				)
			if (liveExport)
				throw new HttpError(
					"CONFLICT",
					"This design is in a live HCB CSV export. Supersede that row on the Grant cards page, or un-approve and keep the grant",
				)
		}

		// Only a card with an HCB id can be cancelled from here. Refused before anything is written, so a "cancel" never leaves a grant standing while saying it took it back.
		if (options.grant === "cancel") {
			if (paidTopUp || liveExport)
				throw new HttpError(
					"CONFLICT",
					"This grant went out as a top-up or a CSV row, which can't be cancelled from here. Un-approve and keep the grant instead",
				)
			if (cardGrant && !cardGrant.hcbCardGrantId)
				throw new HttpError(
					"CONFLICT",
					"This card grant has no HCB id yet, so it can't be cancelled. Check it on the Grant cards page, or un-approve and keep the grant",
				)
		}
	}

	// The latest hand-in's reviews, and any approval left standing on an earlier one. Earlier returns and rejections are history the maker already acted on, so they stay, and the review page's earlier ships keep their reviewer and feedback.
	const latest = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
		.orderBy(submission => submission.createdAt.desc())
		.select("id")
		.first()
	await tx.orm.public.SubmissionReview.where({ invalidated: false })
		.where(review =>
			review.submission.some(submission =>
				and(submission.phase.eq(phase), submission.themeProjectId.eq(themeProjectId)),
			),
		)
		.where(review =>
			latest
				? or(review.result.eq(ReviewResult.APPROVED), review.submissionId.eq(latest.id))
				: review.result.eq(ReviewResult.APPROVED),
		)
		.updateAll({ invalidated: true, invalidatedAt: formatDbTimestamp(new Date()) })

	await tx.orm.public.ThemeProject.where({ id: themeProjectId }).updateFirst({
		...(phase === Phase.DESIGN
			? {
					designApprovedHours: null,
					designApprovedHoursAt: null,
					designBankedCoins: null,
					designReviewComments: reason,
					designSpendableCoins: null,
					designStatus: PhaseStatus.update_requested,
					// With a grant option the terms stay: the maker still holds that grant, so the project stays marked as funded, and the re-approval is held to the same tier and figure.
					...(options.grant ? {} : { grantEmittedAt: null, grantUsd: null, tier: null }),
				}
			: {
					approvedHours: null,
					approvedHoursAt: null,
					buildCoins: null,
					buildReviewComments: reason,
					buildStatus: PhaseStatus.update_requested,
				}),
		...(options.grantExtension ? extensionUpdate(project) : {}),
	})

	// Each reversal reports what it could not take back, so the audit row can say how much of the grant the maker had already spent. The number is in the ledger row's own note as well.
	let unrecoveredCoins = 0

	if (phase === Phase.DESIGN) {
		// Includes the banked half. Forced savings are still savings someone was credited for work that is no longer approved, so they unwind too – otherwise un-approving a design leaves free printer money behind.
		unrecoveredCoins += (
			await reconcileGrant(tx, {
				bucket: CoinBucket.BANKED,
				createdById: adminId,
				kind: LedgerKind.DESIGN_BANKED_HOURS,
				note: `Design un-approved: ${reason}`,
				target: 0,
				themeProjectId,
				userId: project.userId,
			})
		).unrecovered
		unrecoveredCoins += (
			await reconcileGrant(tx, {
				createdById: adminId,
				kind: LedgerKind.DESIGN_EXCESS_HOURS,
				note: `Design un-approved: ${reason}`,
				target: 0,
				themeProjectId,
				userId: project.userId,
			})
		).unrecovered
	}

	if (phase === Phase.BUILD) {
		// The banked half unwinds too, for the same reason the design's does: forced savings are still savings credited for work no longer approved.
		unrecoveredCoins += (
			await reconcileGrant(tx, {
				bucket: CoinBucket.BANKED,
				createdById: adminId,
				kind: LedgerKind.BUILD_BANKED_HOURS,
				note: `Build un-approved: ${reason}`,
				target: 0,
				themeProjectId,
				userId: project.userId,
			})
		).unrecovered
		unrecoveredCoins += (
			await reconcileGrant(tx, {
				createdById: adminId,
				kind: LedgerKind.BUILD_HOURS,
				note: `Build un-approved: ${reason}`,
				target: 0,
				themeProjectId,
				userId: project.userId,
			})
		).unrecovered
		unrecoveredCoins += (
			await reconcileGrant(tx, {
				createdById: adminId,
				kind: LedgerKind.THEME_COMPLETION_BONUS,
				note: `Build un-approved: ${reason}`,
				target: 0,
				themeProjectId,
				userId: project.userId,
			})
		).unrecovered
	}

	return unrecoveredCoins
}

/** The rejection reopen itself, on the handle it is given. Throws on a conflict so the caller's transaction rolls back. Shared with the dispute return-for-changes ending (`returnDisputedPhaseForChanges`), which reopens inside the dispute's own transaction. */
export async function reopenInTransaction(
	tx: DbOrTx,
	themeProjectId: string,
	phase: Phase,
	reason: string,
	options: ReversalOptions,
): Promise<void> {
	const project = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).first()
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	const status = statusFor(project, phase)
	if (status !== PhaseStatus.rejected) throw new HttpError("CONFLICT", "That phase is not rejected")

	// Conditional on the status that was read: an admin double-click, or a reopen racing a resubmission, must not overwrite a newer state.
	const reopened = await tx.orm.public.ThemeProject.where({ id: themeProjectId })
		.where(row =>
			phase === Phase.DESIGN ? row.designStatus.eq(PhaseStatus.rejected) : row.buildStatus.eq(PhaseStatus.rejected),
		)
		.updateAndCount({
			...(phase === Phase.DESIGN
				? { designReviewComments: reason, designStatus: PhaseStatus.update_requested }
				: { buildReviewComments: reason, buildStatus: PhaseStatus.update_requested }),
			...(options.grantExtension ? extensionUpdate(project) : {}),
		})
	if (reopened !== 1) throw new HttpError("CONFLICT", "That phase moved while it was being reopened")
}

async function auditUnapprove(
	themeProjectId: string,
	phase: Phase,
	adminId: string | null,
	adminEmail: string | null,
	reason: string,
	unrecovered: number,
): Promise<void> {
	await logAudit({
		action: AuditAction.ADMIN_UNAPPROVE_PHASE,
		actorEmail: adminEmail,
		actorId: adminId,
		metadata: {
			before: { status: PhaseStatus.approved },
			phase,
			reason,
			// What the reversal could not take back, because the maker had already spent it. Zero in the ordinary case; a number here is the programme carrying a grant that was withdrawn too late.
			unrecoveredCoins: unrecovered,
		},
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
}

async function auditReopen(
	themeProjectId: string,
	phase: Phase,
	adminId: string | null,
	adminEmail: string | null,
	reason: string,
): Promise<void> {
	await logAudit({
		action: AuditAction.ADMIN_REOPEN_PHASE,
		actorEmail: adminEmail,
		actorId: adminId,
		metadata: { phase, reason },
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
}

/** What the phase's review comment reads between a take-back and the decision that replaces it. */
const TAKEN_BACK = "Taken back by its reviewer"

/**
 * The phase of a hand-in whose paid approval was taken back and never replaced, or null.
 *
 * The replacement can be refused after the take-back has committed, which leaves the maker's coins gone and nobody told. The next decision has to say so. `…ReviewedAt` is when a decision last reached the maker, so an approval still held for T2 never counts.
 */
export async function reversedPaidApproval(submissionId: string): Promise<Phase | null> {
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.select("phase", "resolvedAt")
		.include("themeProject", owner =>
			owner.select("buildReviewComments", "buildReviewedAt", "designReviewComments", "designReviewedAt"),
		)
		.include("reviews", reviews =>
			reviews
				.where({ invalidated: true, result: ReviewResult.APPROVED })
				.where(review => review.voidedAt.isNull())
				.select("createdAt", "invalidatedAt"),
		)
		.first()
	const project = submission?.themeProject
	if (!submission || !project || submission.resolvedAt) return null
	const design = submission.phase === Phase.DESIGN
	if ((design ? project.designReviewComments : project.buildReviewComments) !== TAKEN_BACK) return null
	const appliedAt = parseNullableTimestamp(design ? project.designReviewedAt : project.buildReviewedAt)
	if (!appliedAt) return null
	const paid = submission.reviews.some(review => {
		const invalidatedAt = parseNullableTimestamp(review.invalidatedAt)
		// The review's own time is the database's clock and the other two are this server's, so they may differ slightly.
		return (
			parseDbTimestamp(review.createdAt).getTime() <= appliedAt.getTime() + 1000
			&& invalidatedAt !== null
			&& invalidatedAt >= appliedAt
		)
	})
	return paid ? submission.phase : null
}

const STATUS_FOR_RESULT: { readonly [_ in ReviewResult]: PhaseStatus } = Object.freeze({
	[ReviewResult.APPROVED]: PhaseStatus.approved,
	[ReviewResult.REJECTED]: PhaseStatus.rejected,
	[ReviewResult.RETURNED]: PhaseStatus.update_requested,
})

/**
 * Put a ship a reviewer decided back into review, claimed by them, as the first step of changing the decision.
 *
 * A decision that moved nothing the maker holds – an approval still held for T2, a return, a rejection – is taken back on its own (`unpaidOnly`, the `takeBack` route), and the ship is then reviewed like any other. An approval already paid is taken back only by the decision route, right before it records the new decision, so its coins are never gone without a word why. Ari's requeue on a reviewer's own say-so: an approval or rejection is unwound by `unapprovePhase`/`reopenPhase` (with their guards on money that has already moved), then the decision is invalidated and the phase goes back to `in_review`. Only the reviewer's own standing decision on the latest hand-in, while the phase still holds it, and not once T2 has sent it on. The maker has already been told; the new decision tells them again.
 *
 * The checks, the reversal and the status move all run in one transaction, so a step that refuses leaves the decision standing as it was. The audit rows and the claim follow the commit: a failed audit write should not undo a reversal that has already been applied.
 */
export async function takeBackDecision(
	submissionId: string,
	reviewer: { email: string | null; id: string },
	/** An admin with OVERRIDE_DECISIONS may change anyone's decision, not only their own. */
	anyReviewer = false,
	/** Refuse an approval that has already paid the maker: that one is only taken back on the way to its replacement. */
	unpaidOnly = false,
): Promise<{ feedback: string; phase: Phase; takenBack: ReviewResult; themeProjectId: string }> {
	const reason = TAKEN_BACK
	const taken = await db.transaction(async tx => {
		// The maker's lock before anything is read: a resubmission, an hours change, T2 and an override all take it, so everything below stays true until this commits.
		const owned = await tx.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
			.select("id")
			.include("themeProject", project => project.select("userId"))
			.first()
		if (!owned?.themeProject) throw new HttpError("NOT_FOUND", "Submission not found")
		await lockUserCredit(tx, owned.themeProject.userId)

		const submission = await tx.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
			.include("reviews", reviews => reviews.where({ invalidated: false }).orderBy(review => review.createdAt.desc()))
			.include("themeProject", project => project.select("buildStatus", "designStatus", "id", "userId"))
			.first()
		if (!submission?.themeProject) throw new HttpError("NOT_FOUND", "Submission not found")
		const { phase, themeProjectId } = submission
		const [standing] = submission.reviews
		if (!submission.resolvedAt || !submission.resolvedResult || !standing)
			throw new HttpError("CONFLICT", "This ship has no decision to take back")
		if (standing.reviewerId !== reviewer.id && !anyReviewer)
			throw new HttpError("FORBIDDEN", "Only the reviewer who decided can take it back")
		// Own work is refused here, inside the transaction and before anything is unwound: `claimSubmission` after the
		// commit also refuses it, but by then the reversal has already landed, so an admin changing their own decision
		// would get the refusal and the reopen anyway – the override route's own-project block, bypassed.
		if (submission.themeProject.userId === reviewer.id)
			throw new HttpError("FORBIDDEN", "You cannot take back a decision on your own submission")
		if (standing.unifiedApprovedAt) throw new HttpError("CONFLICT", "This approval has already been sent on at T2")
		const expected = STATUS_FOR_RESULT[submission.resolvedResult]
		// A held approval (see `holdForT2` in lib/review-finalize) is still `in_review`: its reviewer can take it back before T2, and there is no credit or status to unwind.
		const current = statusFor(submission.themeProject, phase)
		const heldApproval = expected === PhaseStatus.approved && current === PhaseStatus.in_review
		if (current !== expected && !heldApproval)
			throw new HttpError("CONFLICT", "The project has moved on since this decision")
		if (unpaidOnly && expected === PhaseStatus.approved && !heldApproval)
			throw new HttpError("CONFLICT", "This approval has already been paid. Change it from the decision form instead")
		const latest = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.orderBy(row => row.createdAt.desc())
			.select("id")
			.first()
		if (latest?.id !== submissionId)
			throw new HttpError("CONFLICT", "The maker has handed in again since this decision")

		const unrecovered =
			expected === PhaseStatus.approved && !heldApproval
				? await unapproveInTransaction(tx, themeProjectId, phase, reviewer.id, reason, {})
				: 0
		if (expected === PhaseStatus.rejected) await reopenInTransaction(tx, themeProjectId, phase, reason, {})

		const nowText = formatDbTimestamp(new Date())
		// Conditional on the state the steps above leave, so a resubmission or an override in between is not overwritten. A held approval is already `in_review`, so there is no move to make.
		if (!heldApproval) {
			const moved = await tx.orm.public.ThemeProject.where({ id: themeProjectId })
				.where(row =>
					phase === Phase.DESIGN
						? row.designStatus.eq(PhaseStatus.update_requested)
						: row.buildStatus.eq(PhaseStatus.update_requested),
				)
				.updateAndCount(phaseStatusUpdate(phase, PhaseStatus.in_review))
			if (moved !== 1) throw new HttpError("CONFLICT", "The project moved while the decision was being taken back")
		}
		await tx.orm.public.SubmissionReview.where({ invalidated: false, submissionId }).updateAll({
			invalidated: true,
			invalidatedAt: nowText,
		})
		await tx.orm.public.PhaseSubmission.where({ id: submissionId }).updateFirst({
			resolvedAt: null,
			resolvedResult: null,
		})

		return {
			expected,
			feedback: standing.feedback,
			held: heldApproval,
			phase,
			takenBack: submission.resolvedResult,
			themeProjectId,
			unrecovered,
		}
	})

	// A held approval was never applied, so there is no un-approval to record: the reopen row below is the whole story.
	if (taken.expected === PhaseStatus.approved && !taken.held)
		await auditUnapprove(taken.themeProjectId, taken.phase, reviewer.id, reviewer.email, reason, taken.unrecovered)
	else if (taken.expected === PhaseStatus.rejected)
		await auditReopen(taken.themeProjectId, taken.phase, reviewer.id, reviewer.email, reason)

	await logAudit({
		action: AuditAction.ADMIN_REOPEN_PHASE,
		actorEmail: reviewer.email,
		actorId: reviewer.id,
		metadata: { phase: taken.phase, reason, submissionId, takenBack: taken.takenBack },
		targetId: taken.themeProjectId,
		targetType: "ThemeProject",
	})

	await claimSubmission(submissionId, reviewer.id)
	return {
		feedback: taken.feedback,
		phase: taken.phase,
		takenBack: taken.takenBack,
		themeProjectId: taken.themeProjectId,
	}
}
