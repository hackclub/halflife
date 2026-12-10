import { after } from "next/server"
import { z } from "zod"
import { rateLimitedInMemory } from "@/lib/api"
import { closeDispute, returnDisputedPhaseForChanges, sendDisputedPhaseBack } from "@/lib/disputes"
import { ReviewDisputeOutcome } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { notifyDisputeReply } from "@/lib/notifications"
import { hasRole, Permission, Role } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { disputeMessageSchema } from "@/lib/schemas/admin"
import { boundedText, cuid } from "@/lib/schemas/common"
import { addTimelineComment, removeTimelineComment } from "@/lib/timeline-comments"

/**
 * The review screen's dispute procedures: replying, closing (standing or superseded), sending back for a fresh review, and returning a rejection for changes.
 *
 * Split out of `routers/review`, which holds the rest of the review screen's writes, so the dispute endings sit together and each file stays readable.
 */
const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)
const overrideWrite = writePermissionProcedure(Permission.OVERRIDE_DECISIONS)

const idInput = z.object({ id: cuid }).strict()
const closeDisputeInput = idInput.extend({ outcome: z.enum(["stood", "superseded"]).optional() })

export const reviewDisputesRouter = {
	/**
	 * Pin a staff-only comment to one entry of the dispute timeline: a review decision, a hand-in, a dispute message, the opening note, or the closing line.
	 *
	 * Internal in the way review notes are: the maker is never told and never sees it. The reason is required because it becomes the entry's side discussion, read by whoever settles the dispute next.
	 */
	addTimelineComment: reviewWrite
		.input(
			z
				.object({
					body: boundedText(2000, 1),
					targetId: cuid,
					targetKind: z.enum(["DECISION", "RESUBMISSION", "DISPUTE_MESSAGE", "DISPUTE_NOTE", "DISPUTE_OUTCOME"]),
				})
				.strict(),
		)
		.handler(async ({ context, input }) => {
			const body = sanitize(input.body).trim()
			if (!body) throw new HttpError("VALIDATION_FAILED", "Write the comment first")
			return addTimelineComment(input.targetKind, input.targetId, context.gate.user.id, body)
		}),

	/**
	 * Close the dispute without moving the phase: leave the decision standing (`stood`, the default), or close as `superseded` when the phase has already moved on past it. Sending back is gated harder (`sendDisputeBack`); who may settle is `assertUninvolved`'s call.
	 */
	closeDispute: reviewWrite.input(closeDisputeInput).handler(async ({ context, input }) => {
		const { user } = context.gate
		const outcome = input.outcome ?? ReviewDisputeOutcome.stood
		await closeDispute(input.id, user.id, user.email, hasRole(context.gate.roles, Role.ADMIN), outcome)
		return { resolved: true }
	}),

	/**
	 * A reviewer's reply in a dispute thread.
	 *
	 * The maker is told a reply exists, not the whole thread: the project page is the record. Replying does not close the dispute; a reviewer closes it or sends it back when they are done. Replies are also accepted after the dispute is closed, for late clarification in the thread; they do not reopen it or change its outcome.
	 */
	/**
	 * Remove an internal timeline comment: its author, or an admin.
	 */
	removeTimelineComment: reviewWrite
		.input(idInput)
		.handler(async ({ context, input }) =>
			removeTimelineComment(input.id, context.gate.user.id, hasRole(context.gate.roles, Role.ADMIN)),
		),

	replyToDispute: reviewWrite.input(disputeMessageSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		// The maker's side of this thread is rate-limited because every reply pings someone; the staff side pings the maker, so it carries the same limit.
		if (rateLimitedInMemory(`dispute-message:${context.gate.user.id}`))
			throw new HttpError("RATE_LIMITED", "Slow down. Try again in a moment")

		const dispute = await db.orm.public.ReviewDispute.whereUnique({ id: input.id })
			.select("resolvedAt", "userId")
			.include("submission", sub => sub.select("phase", "themeProjectId"))
			.first()
		if (!dispute?.submission) throw new HttpError("NOT_FOUND", "Dispute not found")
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
	 * Agree a rejection was fixable and return the phase for changes, instead of sending the same work back for a fresh review.
	 *
	 * This undoes the rejection (softening it to a return, with the maker's week to act), so it needs `OVERRIDE_DECISIONS` like `sendDisputeBack`, and the reason is required because it becomes the phase's review comment and the maker's notice. An admin may return a phase they rejected; nobody may return their own filed dispute (see `assertUninvolved`).
	 */
	returnDisputeForChanges: overrideWrite
		.input(idInput.extend({ reason: boundedText(2000, 1) }))
		.handler(async ({ context, input }) => {
			const { user } = context.gate
			const reason = sanitize(input.reason).trim()
			if (!reason) throw new HttpError("VALIDATION_FAILED", "Tell the maker why you're returning this for changes")
			await returnDisputedPhaseForChanges(
				input.id,
				user.id,
				user.email,
				reason,
				hasRole(context.gate.roles, Role.ADMIN),
			)
			return { returned: true }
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
}
