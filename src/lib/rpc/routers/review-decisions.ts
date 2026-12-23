import { mcp } from "@orpc/mcp"
import { after } from "next/server"
import { z } from "zod"
import { getAirtableConfig } from "@/lib/airtable/client"
import { mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusFor } from "@/lib/airtable/sync-labels"
import { ENTRY_TIER } from "@/lib/config/tiers"
import { displayName } from "@/lib/display-name"
import { HcbGrantCardStatus, Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { cancelGrantCard } from "@/lib/grant-card-actions"
import { notifyReviewOutcome } from "@/lib/notifications"
import { hasPermission, Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { deferBuildApproval, isDesignNotApproved } from "@/lib/review-deferred"
import {
	assertReplacementAllowed,
	type FinalizeInput,
	type FinalizeOutcome,
	finalizeReview,
} from "@/lib/review-finalize"
import { signedJustification } from "@/lib/review-platform/justification"
import { publishHeldApproval, publishReviewDecision } from "@/lib/review-publish"
import { reopenPhase, reversedPaidApproval, takeBackDecision, unapprovePhase } from "@/lib/review-reversal"
import { mustFound } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { cuid, idInput } from "@/lib/schemas/common"
import { decisionSchema, overrideSchema } from "@/lib/schemas/review"

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)
const overrideWrite = writePermissionProcedure(Permission.OVERRIDE_DECISIONS)

/** `decide` with the guidance an agent needs and the schema cannot carry: when feedback is required, and where grant movement is capped. */
const decideWrite = reviewWrite.meta(
	mcp.tool({
		annotations: { destructiveHint: true },
		description:
			"Approve, return, or reject one submission by id. `result` is APPROVED, RETURNED or REJECTED; `feedback` is the message the maker reads. Set `takeBack` to replace your own earlier decision, which requires feedback. Grant and tier movement is capped by the maker's request unless the caller also holds MANAGE_CREDIT.",
	}),
)

const overrideBodySchema = overrideSchema.extend({
	action: z.enum(["unapprove", "reopen"]),
	/** A design whose grant has already gone out: `keep` takes back only the coins and leaves the grant with the maker until the design is approved again; `cancel` also cancels the card grant on HCB. */
	grant: z.enum(["keep", "cancel"]).optional(),
	id: cuid,
})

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

export const reviewDecisionsRouter = {
	/**
	 * Decide a ship: approve, return or reject it, replacing the reviewer's own standing decision when `takeBack` is set.
	 *
	 * The take-back runs before the new decision lands, so a ship never sits back in the queue with its coins gone and no word why. A build approval made before its design is approved is deferred and applied when the design is; publishing happens after the response.
	 */
	decide: decideWrite.input(idInput.and(decisionSchema)).handler(async ({ context, input }) => {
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

		const draft: FinalizeInput = {
			deflationReason,
			enforceClaimCeiling: !hasPermission(context.gate.roles, Permission.MANAGE_CREDIT),
			feedback: message,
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

		let feedback = message
		let takenBack = false
		const takingBack = "takeBack" in body && body.takeBack
		// A paid approval that was taken back by a replacement which then failed: the maker has lost its coins and has not been told.
		const reversedPhase = takingBack ? null : await reversedPaidApproval(id)
		// Changing a decision is one step for the reviewer: the old one is taken back only here, on the way to the new one, so a ship never sits back in the queue with its coins gone and no word why. The maker is told what the new decision replaces, and the reviewer's message is the reason.
		if (takingBack) {
			if (!message.trim()) throw new HttpError("VALIDATION_FAILED", "Tell the maker why you're changing your decision")
			// Checked before anything is undone, because the take-back commits on its own and a refusal after it would leave a paid approval reversed with nothing in its place.
			await assertReplacementAllowed(draft)
			const taken = await takeBackDecision(
				id,
				context.gate.user,
				hasPermission(context.gate.roles, Permission.OVERRIDE_DECISIONS),
			)
			takenBack = true
			feedback = `${replacedNote(taken.phase, taken.takenBack, body.result)}\n\n${message}`
		} else if (reversedPhase) {
			if (!message.trim()) throw new HttpError("VALIDATION_FAILED", "Tell the maker why you're changing your decision")
			feedback = `${replacedNote(reversedPhase, ReviewResult.APPROVED, body.result)}\n\n${message}`
		} else if ("replaced" in body && body.replaced) {
			// The decision the reviewer took back on this hand-in. An approval taken back on its own was still held for T2, so the maker never heard of it and there is nothing to say it replaces.
			const [earlier, submission] = await Promise.all([
				db.orm.public.SubmissionReview.where({ invalidated: true, submissionId: id })
					.orderBy(review => review.invalidatedAt.desc())
					.select("result")
					.first(),
				db.orm.public.PhaseSubmission.whereUnique({ id }).select("phase").first(),
			])
			if (earlier && submission && earlier.result !== ReviewResult.APPROVED) {
				if (!message.trim())
					throw new HttpError("VALIDATION_FAILED", "Tell the maker why you're changing your decision")
				feedback = `${replacedNote(submission.phase, earlier.result, body.result)}\n\n${message}`
			}
		}
		const decision: FinalizeInput = { ...draft, feedback }
		const published = { deflationReason, feedback, justification, reason, reviewerEmail: context.gate.user.email }

		let outcome: FinalizeOutcome
		try {
			outcome = await finalizeReview(decision)
		} catch (err) {
			// A build approval made before its design is approved is kept, and applied when the design is.
			if (isDesignNotApproved(err)) {
				await deferBuildApproval(decision, published)
				return { deferred: true }
			}
			// The take-back already committed (coins unwound, submission reopened), so a failed finalize here would strand the ship in the queue with its old decision gone. Finalize is one transaction, so a failure rolled back cleanly and one retry is safe; a deterministic refusal simply refuses again.
			if (!takenBack) throw err
			console.error(
				`[review] replacing the decision on ${id} failed after its take-back; retrying the new decision once:`,
				err,
			)
			outcome = await finalizeReview(decision)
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
		const project = mustFound(
			await db.orm.public.ThemeProject.where({ deletedAt: null, id }).select("userId").first(),
			"Project not found",
		)
		if (project.userId === context.gate.user.id)
			throw new HttpError("FORBIDDEN", "You cannot override a decision on your own project")

		const note = sanitize(reason)
		if (action === "unapprove")
			await unapprovePhase(id, phase, context.gate.user.id, context.gate.user.email, note, {
				grant,
				grantExtension: true,
			})
		else await reopenPhase(id, phase, context.gate.user.id, context.gate.user.email, note, { grantExtension: true })

		// Cancelled after the un-approval commits, not before: a cancel that went through ahead of an un-approval that then refused would leave an approved design with no grant, and the card batch would pay it again. Every card is attempted and failures collected, so one refusal neither strands the cards after it nor skips the terms cleanup below.
		const grantFailures: { cardId: string; why: string }[] = []
		if (grant === "cancel") {
			const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: id })
				.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
				.select("id")
				.all()
			for (const card of cards)
				try {
					await cancelGrantCard(card.id, context.gate.user)
				} catch (err) {
					grantFailures.push({
						cardId: card.id,
						why: err instanceof HttpError ? err.message : "HCB did not answer",
					})
				}

			// Only once every grant is actually gone do its terms stop holding the next approval: clearing them while a card still lives would let a re-approval issue fresh money beside money the maker still holds. Spend that did happen keeps the mark, and the next card is netted against it. Conditional on the design still being un-approved, so a re-approval in the meantime keeps its own terms.
			if (grantFailures.length === 0) {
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
		}

		// After the response: the reversal has already committed, and a Slack or Airtable outage must not fail an admin's action. Registered after the cancels and unconditionally, so the row and the maker hear about the reversal that committed even when a grant cancel failed; the admin is told about the failure below.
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

		if (grantFailures.length > 0) {
			const [first] = grantFailures
			throw new HttpError(
				"CONFLICT",
				`The design was un-approved and its coins taken back, but ${grantFailures.length} grant(s) could not be cancelled (${grantFailures.map(f => f.cardId).join(", ")}), so the maker still has them: ${first?.why ?? "HCB did not answer"}. Cancel them on the Grant cards page`,
			)
		}

		return { ok: true }
	}),
	/**
	 * Take back a decision that moved nothing the maker holds – an approval still held for T2, a return or a rejection – so the ship can be reviewed again like any other, claimed by its reviewer. An approval already paid is changed through `decide` with `takeBack` instead (see `takeBackDecision`).
	 *
	 * The maker isn't told here: the decision that follows says what it replaces (`replaced`). The row goes back to pending with the decision it belonged to.
	 */
	takeBack: reviewWrite.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		const taken = await takeBackDecision(
			input.id,
			context.gate.user,
			hasPermission(context.gate.roles, Permission.OVERRIDE_DECISIONS),
			true,
		)
		after(() =>
			mirrorReviewDecision(
				taken.themeProjectId,
				taken.phase,
				reviewStatusFor(PhaseStatus.in_review),
				null,
				null,
				null,
				null,
			),
		)
		return { feedback: taken.feedback, takenBack: taken.takenBack }
	}),
}
