import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { z } from "zod"
import { getAirtableConfig } from "@/lib/airtable/client"
import { markHeldApproval, mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusFor, reviewStatusForResult } from "@/lib/airtable/sync-labels"
import { UNIFIED_EDITABLE } from "@/lib/airtable/unified-overrides"
import { rateLimitedInMemory } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { ENTRY_TIER } from "@/lib/config/tiers"
import { lockUserCredit } from "@/lib/currency"
import { displayName } from "@/lib/display-name"
import { closeDispute, sendDisputedPhaseBack } from "@/lib/disputes"
import { HcbGrantCardStatus, Phase, PhaseStatus, ReviewDisputeOutcome, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { cancelGrantCard } from "@/lib/grant-card-actions"
import { notifyDisputeReply, notifyReviewOutcome } from "@/lib/notifications"
import { hasPermission, hasRole, Permission, Role } from "@/lib/permissions"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { claimSubmission, releaseClaim } from "@/lib/review-claims"
import { deferBuildApproval, isDesignNotApproved } from "@/lib/review-deferred"
import { type FinalizeInput, type FinalizeOutcome, finalizeReview } from "@/lib/review-finalize"
import { adjustApprovedHours } from "@/lib/review-hours"
import { composeJustification, signedJustification } from "@/lib/review-platform/justification"
import { getReviewDetail } from "@/lib/review-platform/queries"
import { saveUnifiedReview } from "@/lib/review-platform/unified"
import { reviewViewerFor } from "@/lib/review-platform/viewer"
import { publishHeldApproval, publishReviewDecision } from "@/lib/review-publish"
import { reopenPhase, takeBackDecision, unapprovePhase } from "@/lib/review-reversal"
import { withFields } from "@/lib/rows"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { disputeMessageSchema } from "@/lib/schemas/admin"
import { boundedText, cuid } from "@/lib/schemas/common"
import {
	adjustHoursSchema,
	decisionSchema,
	hoursDecisionSchema,
	overrideSchema,
	reviewNoteSchema,
} from "@/lib/schemas/review"
import {
	isRobertConfigured,
	isSporkConfigured,
	recordRobertOutcome,
	refreshFromRobert,
	SPORK_VERDICTS,
	screenWithSpork,
	setSporkVerdict,
	submitToRobert,
	TelescreenError,
} from "@/lib/telescreen"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The review screen's writes: claims, hours, decisions, notes, disputes, reversals and the Telescreen cards.
 *
 * Every handler is the route body it replaces, moved verbatim – same permission gate, same input schema, same library call, same audit, same `after()` publishing (the RPC handler runs in the same request, so `after()` behaves as it did). What changed is only the transport: the client calls these as typed procedures instead of posting to string URLs through the old cast-everything helper in `components/review/api`.
 *
 * Reads stay REST for now: the queue page is server-rendered, the submission detail GET's only browser caller is the offline sync, and everything under `reviews/[id]/files` is cached by exact URL by the offline service worker or serves binary content.
 *
 * Release and the autosaved hours write are also called with fetch `keepalive` from unmount cleanup; the client routes those two through a keepalive link (see `lib/rpc/client`), which is why they are separate procedures rather than flags.
 */

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)
const hoursWrite = writePermissionProcedure(Permission.REVIEW_HOURS)
const unifiedWrite = writePermissionProcedure(Permission.REVIEW_UNIFIED)
const overrideWrite = writePermissionProcedure(Permission.OVERRIDE_DECISIONS)

const idInput = z.object({ id: cuid }).strict()

const unifiedBodySchema = z
	.object({
		approve: z.boolean().default(false),
		// Key count capped at the columns the save can write: values are bounded, but an unbounded record would
		// let one request carry thousands of 20,000-char cells past every other bound.
		fields: z
			.record(z.string(), boundedText(20_000))
			.refine(fields => Object.keys(fields).length <= UNIFIED_EDITABLE.length, "Too many fields")
			.default({}),
		id: cuid,
		screenshots: z.array(boundedText(2000)).max(20).default([]),
	})
	.strict()

const overrideBodySchema = overrideSchema.extend({
	action: z.enum(["unapprove", "reopen"]),
	/** A design whose grant has already gone out: `keep` takes back only the coins and leaves the grant with the maker until the design is approved again; `cancel` also cancels the card grant on HCB. */
	grant: z.enum(["keep", "cancel"]).optional(),
	id: cuid,
})

const robertBodySchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("send") }),
	z.object({
		action: z.literal("outcome"),
		reason: z.string().max(5000).optional(),
		status: z.enum(["approved", "rejected"]),
	}),
])

const sporkBodySchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("run") }),
	z.object({ action: z.literal("verdict"), verdict: z.enum(SPORK_VERDICTS).nullable() }),
])

const EARLIER: { readonly [_ in ReviewResult]: string } = Object.freeze({
	[ReviewResult.APPROVED]: "approval",
	[ReviewResult.REJECTED]: "rejection",
	[ReviewResult.RETURNED]: "request for changes",
})

/** What the maker reads above the reviewer's message when a decision replaces an earlier one: which decision it replaces, and what happened to the coins that one paid. */
function replacedNote(phase: Phase, earlier: ReviewResult, now: ReviewResult): string {
	const what = phase === Phase.DESIGN ? "design" : "build"
	const credit = phase === Phase.DESIGN ? "coins and parts grant" : "coins"
	const head = `Your reviewer has changed their decision. This replaces the earlier ${EARLIER[earlier]} of your ${what}.`
	const money =
		earlier === ReviewResult.APPROVED
			? now === ReviewResult.APPROVED
				? ` The ${credit} from that approval have been worked out again from this one.`
				: ` The ${credit} from that approval have been taken back.`
			: ""
	return `${head}${money} Their reason is below.`
}

export const reviewRouter = {
	/**
	 * Leave a note for other reviewers, or flag the project, from this ship.
	 *
	 * Every note is about the project of the ship it is written from, so a note cannot be pinned on a project the reviewer has not opened. A project carries at most one standing flag.
	 */
	addNote: reviewWrite.input(reviewNoteSchema).handler(async ({ context, input }) => {
		const { body, flag, submissionId } = input

		const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
			.select("id")
			.include("themeProject", proj => proj.select("deletedAt", "id", "userId"))
			.first()
		const project = submission?.themeProject
		// The same null the review screen gives a reviewer's own work, which does not confirm the ship exists.
		if (!project || project.deletedAt || project.userId === context.gate.user.id)
			throw new HttpError("NOT_FOUND", "Ship not found")

		if (flag) {
			const standing = await db.orm.public.ReviewNote.where({ clearedAt: null, flag: true, themeProjectId: project.id })
				.select("id")
				.first()
			if (standing) throw new HttpError("CONFLICT", "This project is already flagged")
		}

		const note = await db.orm.public.ReviewNote.create({
			authorId: context.gate.user.id,
			body: sanitize(body),
			flag,
			makerId: project.userId,
			// Every note is about the project. The ship is kept only as a record of where it was written.
			submissionId: flag ? null : submission.id,
			themeProjectId: project.id,
		})

		return { id: note.id }
	}),

	/**
	 * Re-deflating an approval's journal entries, or its whole-project time, without taking the decision back: the approval is re-paid at the new total, its justification is composed again from the new numbers, and the row follows. The maker is not messaged.
	 */
	adjustHours: hoursWrite.input(adjustHoursSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const outcome = await adjustApprovedHours(
			input.id,
			context.gate.user,
			input.entries.map(entry => ({
				comments: sanitizeOptional(entry.comments),
				hoursApproved: entry.hoursApproved,
				id: entry.id,
			})),
			{
				canExceedClaim: hasPermission(context.gate.roles, Permission.MANAGE_CREDIT),
				project: input.project ? { hours: input.project.hours, note: sanitize(input.project.note) } : null,
			},
		)

		// The approval's account quotes the hours and each entry's deflation note, so it is written again from them. Only a website approval has one; the reviewer's hand edits to it are replaced, and T2 is where to change the text from here.
		const review = await db.orm.public.SubmissionReview.where({ invalidated: false, submissionId: input.id })
			.orderBy(row => row.createdAt.desc())
			.first()
		let justification: string | undefined
		if (review?.justification) {
			const viewer = reviewViewerFor(context.gate)
			const detail = await getReviewDetail(input.id, viewer)
			if (detail) {
				const text = composeJustification({
					approvedAt: parseDbTimestamp(review.createdAt),
					approvedHours: outcome.approvedHours,
					claimedHours: detail.breakdown.journalHoursClaimed + detail.breakdown.hackatimeClaimedHours,
					context: detail.justification,
					entries: detail.entries,
					hackatimeHours: detail.breakdown.hackatimeHours,
					hackatimeLinks: detail.breakdown.hackatimeLinks,
					// A whole-project deflation is accounted for by its own note, which the review keeps as `deflationReason`.
					...(review.projectHours === null ? {} : { hoursJustification: review.deflationReason ?? "", project: true }),
					reviewer: viewer.displayName,
					technicalFeatures: review.technicalFeatures ?? "",
				})
				justification = signedJustification(text, viewer.displayName)
				await db.orm.public.SubmissionReview.where({ id: review.id }).update({ justification })
			}
		}

		// A held approval's row shows its T1 columns (see `markHeldApproval`), so it takes the new hours and account and keeps `T1 Approved`.
		if (outcome.held)
			after(() =>
				markHeldApproval(outcome.themeProjectId, outcome.phase, {
					approvedHours: outcome.approvedHours,
					deflationReason: review?.deflationReason ?? null,
					justification: justification ?? review?.justification ?? null,
					reason: review?.reason ?? null,
					reviewerEmail: review?.reviewerEmail ?? null,
				}),
			)
		// Same status, note and reviewer as the approval, so the row only picks up the new hours and account.
		else
			after(() =>
				mirrorReviewDecision(
					outcome.themeProjectId,
					outcome.phase,
					reviewStatusForResult(ReviewResult.APPROVED),
					review?.feedback || null,
					context.gate.user.email,
					null,
					review?.reason ?? null,
					justification,
				),
			)

		return { approvedHours: outcome.approvedHours, unrecovered: outcome.unrecovered }
	}),

	/** Claim a ship for review. */
	claim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		const result = await claimSubmission(input.id, context.gate.user.id)
		if (!result.ok)
			throw new HttpError(
				"CLAIMED_BY_OTHER",
				`${result.heldByName ?? "Another reviewer"} is reviewing this until ${result.expiresAt.toISOString()}`,
				{ expiresAt: result.expiresAt, heldBy: result.heldBy },
			)

		await logAudit({
			action: AuditAction.REVIEW_CLAIM,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { expiresAt: result.expiresAt.toISOString() },
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { expiresAt: result.expiresAt.toISOString() }
	}),

	/**
	 * Close the dispute without moving the phase: leave the disputed decision standing (`stood`, the default), or close it as `superseded` when the phase has already moved on past that decision and neither standing nor sending back still applies.
	 *
	 * A reviewer's judgement that the decision was right, so nothing moves but the dispute itself. Sending one back for review is the other ending, and is gated harder (`sendDisputeBack`). An admin may close a dispute about their own decision; a reviewer may not, and nobody may close their own filed dispute (see `assertUninvolved`).
	 */
	closeDispute: reviewWrite
		.input(z.object({ id: cuid, outcome: z.enum(["stood", "superseded"]).optional() }).strict())
		.handler(async ({ context, input }) => {
			await closeDispute(
				input.id,
				context.gate.user.id,
				context.gate.user.email,
				hasRole(context.gate.roles, Role.ADMIN),
				input.outcome ?? ReviewDisputeOutcome.stood,
			)
			return { resolved: true }
		}),

	/**
	 * Decide a ship: approve, return or reject it, replacing the reviewer's own standing decision when `takeBack` is set.
	 *
	 * The take-back runs before the new decision lands, so a ship never sits back in the queue with its coins gone and no word why. A build approval made before its design is approved is deferred and applied when the design is; publishing happens after the response.
	 */
	decide: reviewWrite.input(z.object({ id: cuid }).strict().and(decisionSchema)).handler(async ({ context, input }) => {
		const { id, ...body } = input

		// The tier table is the reviewer's whole vocabulary for funding. Writing a freehand dollar amount straight onto a grant row is an admin action – otherwise REVIEWER quietly carries the authority MANAGE_CREDIT withholds.
		if (
			"grantUsdOverride" in body
			&& body.grantUsdOverride !== undefined
			&& !hasPermission(context.gate.roles, Permission.MANAGE_CREDIT)
		)
			throw new HttpError("FORBIDDEN", "Overriding the grant amount requires the MANAGE_CREDIT permission")

		// The same hole one step removed: the tier decides the grant via the tier table, so raising it above what the maker requested mints parts money without MANAGE_CREDIT either. A reviewer may still lower it (or keep it); only the raise needs the permission. Checked on design approvals, which is the only place the tier moves money.
		if (
			"tier" in body
			&& body.tier !== null
			&& body.tier !== undefined
			&& !hasPermission(context.gate.roles, Permission.MANAGE_CREDIT)
		) {
			const sub = await db.orm.public.PhaseSubmission.whereUnique({ id })
				.select("phase")
				.include("themeProject", project => project.select("requestedTier", "tier"))
				.first()
			// A missing request is not a missing ceiling: with nothing asked for, Tier 1 is the most a reviewer may grant on their own, the same rule finalizeReview applies under the lock.
			const cap =
				sub?.phase === Phase.DESIGN
					? (sub.themeProject?.requestedTier ?? sub.themeProject?.tier ?? ENTRY_TIER.id)
					: null
			if (cap !== null && body.tier > cap)
				throw new HttpError(
					"FORBIDDEN",
					"Raising the tier above what the maker requested requires the MANAGE_CREDIT permission",
				)
		}

		const message = sanitize(body.feedback ?? "")
		let feedback = message
		// Changing a decision is one step for the reviewer: the old one is taken back only here, on the way to the new one, so a ship never sits back in the queue with its coins gone and no word why. The maker is told what the new decision replaces, and the reviewer's message is the reason.
		if ("takeBack" in body && body.takeBack) {
			if (!message.trim()) throw new HttpError("VALIDATION_FAILED", "Tell the maker why you're changing your decision")
			const taken = await takeBackDecision(
				id,
				context.gate.user,
				hasPermission(context.gate.roles, Permission.OVERRIDE_DECISIONS),
			)
			feedback = `${replacedNote(taken.phase, taken.takenBack, body.result)}\n\n${message}`
		}
		// The reviewer's internal note, which is the console's equivalent of Ari's "Justification notes".
		const reason = "reason" in body ? sanitizeOptional(body.reason) : null
		// Ari's `justification.deflation_reason`: why the hours came down, kept out of the internal note so the deflation column says only that. The review screen no longer sends one – its justification quotes each entry's own note – but a page opened before that change still may.
		const deflationReason = "deflationReason" in body ? sanitizeOptional(body.deflationReason) : null
		// A whole-project deflation: on an approval its time is the hours override, and on a return it is only kept, for the resubmission to start from.
		const projectHours = "projectHours" in body ? (body.projectHours ?? null) : null
		// The account the screen composed, signed here so an approval cannot go out without the sign-off. Plain text that is only ever shown as text (the base, and a textarea), so it is trimmed rather than run through `sanitize`, which would write `&amp;` into the record.
		const justification =
			"justification" in body && body.justification
				? signedJustification(body.justification, displayName(context.gate.user, "Reviewer"))
				: null

		const decision: FinalizeInput = {
			deflationReason,
			enforceClaimCeiling: !hasPermission(context.gate.roles, Permission.MANAGE_CREDIT),
			feedback,
			grantUsdOverride: "grantUsdOverride" in body ? (body.grantUsdOverride ?? null) : null,
			// An approval waits for T2 when there is a base the row can be sent on from. A deployment with no Airtable has no T2 to wait for, so it applies as before.
			holdForT2:
				body.result === ReviewResult.APPROVED
				&& (await getProgramSettings()).airtableSyncEnabled
				&& getAirtableConfig() !== null,
			hoursOverride: body.result === ReviewResult.APPROVED ? (projectHours ?? body.hoursOverride ?? null) : null,
			justification,
			projectHours,
			reason,
			result: body.result,
			reviewerEmail: context.gate.user.email,
			reviewerId: context.gate.user.id,
			reviewerName: context.gate.user.name,
			submissionId: id,
			technicalFeatures: "technicalFeatures" in body ? sanitizeOptional(body.technicalFeatures) : null,
			tier: "tier" in body ? (body.tier ?? null) : null,
		}
		const published = { deflationReason, feedback, justification, reason, reviewerEmail: context.gate.user.email }

		let outcome: FinalizeOutcome
		try {
			outcome = await finalizeReview(decision)
		} catch (err) {
			// A build approval made before its design is approved is kept, and applied when the design is.
			if (!isDesignNotApproved(err)) throw err
			await deferBuildApproval(decision, published)
			return { deferred: true }
		}

		// After the response: moving the row and telling the maker must not hold up the reviewer, and a Slack or Airtable outage must not fail a decision that has already committed. A held approval tells nobody yet: its row reads `T1 Approved`, and T2 sends the row and its notice when an admin applies it.
		after(async () => {
			if (outcome.held) await publishHeldApproval(outcome, published)
			else await publishReviewDecision(outcome, published)
		})

		return { outcome }
	}),

	/**
	 * Reverse a decision on a project: un-approve it (taking coins, and optionally the grant, back) or reopen it for a fresh review.
	 *
	 * Both actions leave the phase on "needs changes", which is the one state a maker is expected to go and act on, so both tell them and both grant them a week to act with (`grantExtension`). The notification and the extension are here rather than inside `unapprovePhase`/`reopenPhase` because Ari's own revert calls them on its way back to "in review" – a transient state the maker never holds – and one message, and one week, per real change is the whole point.
	 */
	overrideDecision: overrideWrite.input(overrideBodySchema).handler(async ({ context, input }) => {
		const { action, grant, id, phase, reason } = input
		if (grant && (action !== "unapprove" || phase !== Phase.DESIGN))
			throw new HttpError("VALIDATION_FAILED", "Only a design un-approval carries a grant")

		// Same rule as the other admin actions on a project: an admin cannot reverse a decision on their own work, which would also hand them a week's extension on it.
		const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id }).select("userId").first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")
		if (project.userId === context.gate.user.id)
			throw new HttpError("FORBIDDEN", "You cannot override a decision on your own project")

		const note = sanitize(reason)
		if (action === "unapprove")
			await unapprovePhase(id, phase, context.gate.user.id, context.gate.user.email, note, {
				grant,
				grantExtension: true,
			})
		else await reopenPhase(id, phase, context.gate.user.id, context.gate.user.email, note, { grantExtension: true })

		// After the response: the reversal has already committed, and a Slack or Airtable outage must not fail an admin's action.
		after(async () => {
			// Both actions leave the phase on "needs changes", so the row follows it there rather than keeping the decision that was just undone – and the note goes with that decision, so it is replaced by the admin's reason. The reviewer's justification is cleared with it.
			await mirrorReviewDecision(
				id,
				phase,
				reviewStatusFor(PhaseStatus.update_requested),
				note || null,
				null,
				null,
				null,
			)
			await notifyReviewOutcome({
				note: note || null,
				phase,
				// Returned, not rejected: the maker can act on this one, which is exactly what `next` tells them.
				result: "RETURNED",
				themeProjectId: id,
			})
		})

		// Cancelled after the un-approval commits, not before: a cancel that went through ahead of an un-approval that then refused would leave an approved design with no grant, and the card batch would pay it again. This way a failed cancel leaves the grant kept, which the admin is told.
		if (grant === "cancel") {
			const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: id })
				.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
				.select("id")
				.all()
			for (const card of cards)
				try {
					await cancelGrantCard(card.id, context.gate.user)
				} catch (err) {
					const why = err instanceof HttpError ? err.message : "HCB did not answer"
					throw new HttpError(
						"CONFLICT",
						`The design was un-approved and its coins taken back, but the grant could not be cancelled, so the maker still has it: ${why}. Cancel it on the Grant cards page`,
					)
				}

			// The grant is gone, so its terms no longer hold the next approval, and a project that spent nothing of it is not funded any more (which is what lets it be deleted). Spend that did happen keeps the mark, and the next card is netted against it. Conditional on the design still being un-approved, so a re-approval in the meantime keeps its own terms.
			const cancelled = await db.orm.public.HcbGrantCard.where({
				phase: Phase.DESIGN,
				status: HcbGrantCardStatus.CANCELED,
				themeProjectId: id,
			})
				.select("spentCents")
				.all()
			const spent = cancelled.some(card => (card.spentCents ?? 0) > 0)
			await db.orm.public.ThemeProject.where({ id })
				.where(row => row.designStatus.neq(PhaseStatus.approved))
				.updateAll({ grantUsd: null, tier: null, ...(spent ? {} : { grantEmittedAt: null }) })
		}

		return { ok: true }
	}),

	/** Hand a claim back. */
	releaseClaim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		await releaseClaim(input.id, context.gate.user.id)

		await logAudit({
			action: AuditAction.REVIEW_RELEASE,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { ok: true }
	}),

	/**
	 * Remove a note, or clear a flag, which keeps the row as the record of who flagged the project and who cleared it. A note is removed by its author or an admin; a flag is cleared by its author or anyone who may override decisions.
	 */
	removeNote: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		const note = await db.orm.public.ReviewNote.whereUnique({ id: input.id })
			.select("authorId", "clearedAt", "flag")
			.first()
		if (!note || note.clearedAt) throw new HttpError("NOT_FOUND", "Note not found")

		const own = note.authorId === context.gate.user.id
		if (note.flag) {
			if (!own && !hasPermission(context.gate.roles, Permission.OVERRIDE_DECISIONS))
				throw new HttpError("FORBIDDEN", "Only the reviewer who flagged this project, or an admin, can clear the flag")
			await db.orm.public.ReviewNote.where({ id: input.id }).update({
				clearedAt: formatDbTimestamp(new Date()),
				clearedById: context.gate.user.id,
			})
			return { id: input.id }
		}

		if (!own && !hasRole(context.gate.roles, Role.ADMIN))
			throw new HttpError("FORBIDDEN", "Only the note's author, or an admin, can remove it")
		await db.orm.public.ReviewNote.where({ id: input.id }).delete()
		return { id: input.id }
	}),

	/**
	 * A reviewer's reply in a dispute thread.
	 *
	 * The maker is told a reply exists, not the whole thread: the project page is the record. Replying does not close the dispute; a reviewer closes it or sends it back when they are done.
	 */
	replyToDispute: reviewWrite.input(disputeMessageSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		// The maker's side of this thread is rate-limited because every reply pings someone; the staff side pings the maker, so it carries the same limit.
		if (rateLimitedInMemory(`dispute-message:${context.gate.user.id}`))
			throw new HttpError("RATE_LIMITED", "Slow down. Try again in a moment")

		const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: input.id })
			.select("resolvedAt", "userId")
			.include("submission", sub => sub.select("phase", "themeProjectId"))
			.first()
		if (!dispute?.submission) throw new HttpError("NOT_FOUND", "Dispute not found")
		if (dispute.resolvedAt) throw new HttpError("CONFLICT", "That dispute is already resolved")
		// A "reviewer" reply on a dispute the caller filed about their own project would be ruling in their own favour
		// with a staff voice, which close/send-back already refuse (`assertUninvolved`). The decider replying is the
		// legitimate case this leaves alone: they are not the filer.
		if (dispute.userId === context.gate.user.id)
			throw new HttpError("FORBIDDEN", "You cannot reply as a reviewer to your own dispute")
		const { submission } = dispute

		const message = await db.orm.public.ReviewDisputeMessage.create({
			authorId: context.gate.user.id,
			body: sanitize(input.body),
			disputeId: input.id,
			fromReviewer: true,
		})

		after(() =>
			notifyDisputeReply({
				body: message.body,
				phase: submission.phase,
				themeProjectId: submission.themeProjectId,
			}),
		)

		return { id: message.id }
	}),

	/**
	 * The review screen's Robert card: send the project to Robert now and read it back, or, for admins, record our decision in Robert once its fraud review has passed.
	 *
	 * Held to the review screen's rules: REVIEW_SUBMISSIONS, and a 404 for your own work.
	 */
	robertAction: reviewWrite
		.input(z.object({ id: cuid }).strict().and(robertBodySchema))
		.handler(async ({ context, input }) => {
			const { id, ...body } = input
			const submission = await db.orm.public.PhaseSubmission.whereUnique({ id })
				.select("themeProjectId")
				.include("themeProject", proj => proj.select("deletedAt", "id", "userId"))
				.first()
			const project = submission?.themeProject
			if (!project || project.deletedAt || project.userId === context.gate.user.id)
				throw new HttpError("NOT_FOUND", "Ship not found")
			if (!isRobertConfigured()) throw new HttpError("NOT_CONFIGURED", "Robert isn't set up. Add ROBERT_API_KEY first.")

			try {
				if (body.action === "send") {
					await submitToRobert(project.id, displayName(context.gate.user, "Reviewer"))
					await refreshFromRobert(project.id)
					return { ok: true }
				}
				if (!hasRole(context.gate.roles, Role.ADMIN))
					throw new HttpError("FORBIDDEN", "Only admins record outcomes in Robert")
				await recordRobertOutcome(project.id, body.status, body.reason ?? null)
				return { ok: true }
			} catch (err) {
				if (err instanceof TelescreenError) throw new HttpError("CONFLICT", err.message)
				throw err
			}
		}),

	/**
	 * Approve or deny a batch of entry hours while their phase is in review.
	 *
	 * Batched, because a reviewer approves a whole project's hours in one pass and one request per entry would be a dozen round trips per review. These numbers feed `getHoursBreakdown` and therefore the payout, so the batch is scoped to work actually awaiting review: every entry must belong to a phase that is `in_review`, and another reviewer's live claim refuses the whole batch. Without that, a REVIEW_HOURS holder could rewrite accepted hours on a draft project or after a decision, which a later un-approve/re-approve cycle would then pay against.
	 */
	saveSessionHours: hoursWrite.input(hoursDecisionSchema).handler(async ({ context, input }) => {
		const sessionIds = input.decisions.filter(d => d.kind === "session").map(d => d.id)
		const linkIds = input.decisions.filter(d => d.kind === "hackatime").map(d => d.id)
		const now = new Date()

		const nowText = formatDbTimestamp(now)
		const applied = await db.transaction(async tx => {
			const [sessions, links] = await Promise.all([
				sessionIds.length > 0
					? tx.orm.public.WorkSession.where({ deletedAt: null })
							.where(session => session.id.in(sessionIds))
							.select("hoursApproved", "hoursClaimed", "id", "phase", "themeProjectId")
							.include("themeProject", project => project.select("buildStatus", "designStatus", "userId"))
							.all()
					: [],
				linkIds.length > 0
					? tx.orm.public.HackatimeLink.where(link => link.id.in(linkIds))
							.select("cachedSeconds", "hoursApproved", "id", "phase", "themeProjectId")
							.include("themeProject", project => project.select("buildStatus", "designStatus", "userId"))
							.all()
					: [],
			])

			// All or nothing: a decision naming an entry that is gone is a stale page, not a partial success.
			if (sessions.length !== sessionIds.length || links.length !== linkIds.length)
				throw new HttpError("NOT_FOUND", "One of those entries no longer exists")

			// Approving hours is the other half of the money path, so it needs the same rule the decision route has: nobody rules on their own work.
			const all = [...sessions, ...links].map(row => {
				if (!row.themeProject) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
				return withFields(row, { themeProject: row.themeProject })
			})
			if (all.some(row => row.themeProject.userId === context.gate.user.id))
				throw new HttpError("FORBIDDEN", "You cannot approve hours on your own work")

			// The same per-user credit lock the decision path takes. A decision freezes a total computed from these very rows, so a batch that rewrote them without the lock could change the number a decision is about to freeze. One lock per distinct user, because a batch can span several projects and several people, taken in a fixed order so two batches covering the same people queue behind each other instead of deadlocking.
			const userIds = [...new Set(all.map(row => row.themeProject.userId))].toSorted()
			for (const userId of userIds) await lockUserCredit(tx, userId)

			for (const row of all) {
				const status = statusFor(row.themeProject, row.phase)
				if (status !== PhaseStatus.in_review)
					throw new HttpError("PHASE_LOCKED", "Hours can only be approved while the phase is in review")
			}

			// Reviewer-set hours replace the entry's own figure, so raising one is the same credit decision a decision-level override is – and this route is the other half of that path. A REVIEW_HOURS holder may accept or cut the claim, but only MANAGE_CREDIT may pay above what was logged. The ceiling is the larger of the claim and an approval already on the row, so restating an approved number stays possible.
			if (!hasPermission(context.gate.roles, Permission.MANAGE_CREDIT)) {
				const ceilings = new Map<string, number>()
				for (const row of sessions) ceilings.set(row.id, Math.max(row.hoursClaimed, row.hoursApproved ?? 0))
				// Tracked seconds are the most a link can reach: the overlap subtraction only ever lowers the computed figure. Rounded up to the two decimals an approval carries, so approving the displayed total is not refused by its own rounding.
				for (const row of links)
					ceilings.set(
						row.id,
						Math.max(row.hoursApproved ?? 0, Math.ceil(((row.cachedSeconds ?? 0) / 3600) * 100) / 100),
					)
				for (const decision of input.decisions)
					if (decision.hoursApproved > (ceilings.get(decision.id) ?? 0))
						throw new HttpError(
							"FORBIDDEN",
							"Approving more hours than were logged requires the MANAGE_CREDIT permission",
						)
			}

			// Ari owns its own decisions, but a claim another Half Life reviewer holds is theirs until it expires.
			const pairs = [...new Map(all.map(row => [`${row.themeProjectId}:${row.phase}`, row])).values()]
			const openSubmissions = await tx.orm.public.PhaseSubmission.where({ resolvedAt: null })
				.where(submission =>
					or(
						...pairs.map(row => and(submission.phase.eq(row.phase), submission.themeProjectId.eq(row.themeProjectId))),
					),
				)
				.include("claim", claim => claim.select("expiresAt", "reviewerId"))
				.all()
			const blocked = openSubmissions.some(
				submission =>
					submission.claim
					&& submission.claim.reviewerId !== context.gate.user.id
					&& parseDbTimestamp(submission.claim.expiresAt) > now,
			)
			if (blocked) throw new HttpError("CLAIMED_BY_OTHER", "Another reviewer is deciding this phase right now")

			const changes: { kind: string; id: string; before: number | null; after: number }[] = []

			for (const decision of input.decisions)
				if (decision.kind === "session") {
					const before = await tx.orm.public.WorkSession.whereUnique({ id: decision.id })
						.select("hoursApproved")
						.first()
					if (!before) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
					// Conditional on the phase still being in review: a decision or a withdrawal that commits between the checks above and this write makes it match nothing, and the batch rolls back.
					const updated = await tx.orm.public.WorkSession.where({ id: decision.id })
						.where(session =>
							or(
								and(
									session.phase.eq(Phase.DESIGN),
									session.themeProject.some(project => project.designStatus.eq(PhaseStatus.in_review)),
								),
								and(
									session.phase.eq(Phase.BUILD),
									session.themeProject.some(project => project.buildStatus.eq(PhaseStatus.in_review)),
								),
							),
						)
						.updateAndCount({
							hoursApproved: decision.hoursApproved,
							reviewComments: sanitizeOptional(decision.comments),
							reviewedAt: nowText,
							reviewedById: context.gate.user.id,
						})
					if (updated !== 1) throw new HttpError("PHASE_LOCKED", "The phase moved while its hours were approved")
					changes.push({
						after: decision.hoursApproved,
						before: before.hoursApproved,
						id: decision.id,
						kind: "session",
					})
				} else {
					const before = await tx.orm.public.HackatimeLink.whereUnique({ id: decision.id })
						.select("hoursApproved")
						.first()
					if (!before) throw new HttpError("NOT_FOUND", "One of those entries no longer exists")
					const updated = await tx.orm.public.HackatimeLink.where({ id: decision.id })
						.where(link =>
							or(
								and(
									link.phase.eq(Phase.DESIGN),
									link.themeProject.some(project => project.designStatus.eq(PhaseStatus.in_review)),
								),
								and(
									link.phase.eq(Phase.BUILD),
									link.themeProject.some(project => project.buildStatus.eq(PhaseStatus.in_review)),
								),
							),
						)
						.updateAndCount({
							hoursApproved: decision.hoursApproved,
							reviewedAt: nowText,
							reviewedById: context.gate.user.id,
						})
					if (updated !== 1) throw new HttpError("PHASE_LOCKED", "The phase moved while its hours were approved")
					changes.push({
						after: decision.hoursApproved,
						before: before.hoursApproved,
						id: decision.id,
						kind: "hackatime",
					})
				}

			return changes
		})

		await logAudit({
			action: AuditAction.REVIEW_APPROVE_HOURS,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { changes: applied },
			targetId: applied[0]?.id ?? null,
			targetType: "WorkSession",
		})

		return { changes: applied, updated: applied.length }
	}),

	/**
	 * T2: save an admin's fields for a website approval and write them to its Airtable row, or approve it, which also ticks `Automation - Submit to Unified YSWS`.
	 *
	 * REVIEW_UNIFIED is ADMIN's alone. The rules beyond it – not your own project, not one already sent – are enforced by `saveUnifiedReview`.
	 */
	saveUnified: unifiedWrite.input(unifiedBodySchema).handler(({ context, input }) => {
		const { id, ...data } = input
		return saveUnifiedReview(id, context.gate.user.id, data)
	}),

	/**
	 * Agree with a dispute and send the hand-in back for a fresh review.
	 *
	 * This undoes a decision and re-sends the ship, so it needs `OVERRIDE_DECISIONS` rather than the plain review permission that replying and closing take. It is the admin ending, so an admin may uphold a dispute about their own decision; nobody may uphold their own filed dispute (see `assertUninvolved`).
	 */
	sendDisputeBack: overrideWrite.input(idInput).handler(async ({ context, input }) => {
		await sendDisputedPhaseBack(
			input.id,
			context.gate.user.id,
			context.gate.user.email,
			hasRole(context.gate.roles, Role.ADMIN),
		)
		return { sentBack: true }
	}),

	/**
	 * The review screen's Spork card: screen the repo again, after the response because a big STEP model takes minutes, or mark the flag real or false (null clears the mark).
	 *
	 * Held to the review screen's rules: REVIEW_SUBMISSIONS, and a 404 for your own work.
	 */
	sporkAction: reviewWrite
		.input(z.object({ id: cuid }).strict().and(sporkBodySchema))
		.handler(async ({ context, input }) => {
			const { id, ...body } = input
			const submission = await db.orm.public.PhaseSubmission.whereUnique({ id })
				.select("themeProjectId")
				.include("themeProject", proj => proj.select("deletedAt", "id", "userId"))
				.first()
			const project = submission?.themeProject
			if (!project || project.deletedAt || project.userId === context.gate.user.id)
				throw new HttpError("NOT_FOUND", "Ship not found")

			if (body.action === "verdict") {
				await setSporkVerdict(project.id, body.verdict, displayName(context.gate.user, "Reviewer"))
				return { ok: true }
			}
			if (!isSporkConfigured()) throw new HttpError("NOT_CONFIGURED", "Spork isn't set up. Add SPORK_API_KEY first.")
			after(async () => {
				try {
					await screenWithSpork(project.id)
				} catch (err) {
					console.error("[spork] screen failed:", err)
				}
			})
			return { queued: true }
		}),
}
