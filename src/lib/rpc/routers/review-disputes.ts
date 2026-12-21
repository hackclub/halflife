import { mcp } from "@orpc/mcp"
import { after } from "next/server"
import { z } from "zod"
import { closeDispute, returnDisputedPhaseForChanges, sendDisputedPhaseBack } from "@/lib/disputes"
import { Phase, PhaseStatus, ReviewDisputeOutcome } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { notifyDisputeReply } from "@/lib/notifications"
import { hasPermission, hasRole, Permission, Role } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { listDisputes } from "@/lib/queries/admin-disputes"
import { getDisputeView } from "@/lib/queries/dispute-view"
import { assertNotRateLimited } from "@/lib/rpc/router-helpers"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { disputeMessageSchema } from "@/lib/schemas/admin"
import { boundedText, cuid, idInput } from "@/lib/schemas/common"
import { addTimelineComment, removeTimelineComment } from "@/lib/timeline-comments"

/**
 * The review screen's dispute procedures: replying, closing (standing or superseded), sending back for a fresh review, and returning a rejection for changes.
 *
 * Split out of `routers/review`, which holds the rest of the review screen's writes, so the dispute endings sit together and each file stays readable.
 */
const reviewRead = permissionProcedure(Permission.REVIEW_SUBMISSIONS)
const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)
const overrideWrite = writePermissionProcedure(Permission.OVERRIDE_DECISIONS)

const closeDisputeInput = idInput.extend({ outcome: z.enum(["stood", "superseded"]).optional() })

const listDisputesInput = z.object({
	handler: cuid.optional(),
	limit: z.number().int().min(1).max(200).default(50),
	offset: z.number().int().min(0).default(0),
	phase: z.enum(Phase).optional(),
	phaseStatus: z.enum([...Object.values(PhaseStatus), "not_approved"]).optional(),
	query: z.string().trim().max(200).optional(),
	reviewer: z.union([cuid, z.literal("ari")]).optional(),
	state: z.enum(["all", "closed", "open"]).default("open"),
	waiting: z.enum(["maker", "staff"]).optional(),
})

/** How a dispute tool describes itself to an MCP client. */
const tool = (description: string, readOnlyHint = false) => mcp.tool({ annotations: { readOnlyHint }, description })

export const reviewDisputesRouter = {
	/**
	 * Pin a staff-only comment to one entry of the dispute timeline: a review decision, a hand-in, a dispute message, the opening note, or the closing line.
	 *
	 * Internal in the way review notes are: the maker is never told and never sees it. The reason is required because it becomes the entry's side discussion, read by whoever settles the dispute next.
	 */
	addTimelineComment: reviewWrite
		.meta(
			tool(
				"Pin a staff-only comment to one dispute timeline entry. The maker never sees it. targetId is the review, hand-in or message id, or the dispute id for DISPUTE_NOTE and DISPUTE_OUTCOME.",
			),
		)
		.input(
			z
				.object({
					body: boundedText(2000, 1),
					targetId: cuid,
					targetKind: z.enum(["DECISION", "RESUBMISSION", "DISPUTE_MESSAGE", "DISPUTE_NOTE", "DISPUTE_OUTCOME"]),
				})
				.strict(),
		)
		.handler(({ context, input }) => {
			const body = sanitize(input.body).trim()
			if (!body) throw new HttpError("VALIDATION_FAILED", "Write the comment first")
			return addTimelineComment(input.targetKind, input.targetId, context.gate.user.id, body)
		}),

	/**
	 * Close the dispute without moving the phase: leave the decision standing (`stood`, the default), or close as `superseded` when the phase has already moved on past it. Sending back is gated harder (`sendDisputeBack`); who may settle is `assertUninvolved`'s call.
	 */
	closeDispute: reviewWrite
		.meta(
			tool(
				"Close an open dispute without changing the phase. id is the dispute id. outcome: stood (default, the decision stands) or superseded (the phase has since moved on).",
			),
		)
		.input(closeDisputeInput)
		.handler(async ({ context, input }) => {
			const { user } = context.gate
			const outcome = input.outcome ?? ReviewDisputeOutcome.stood
			await closeDispute(input.id, user.id, user.email, hasRole(context.gate.roles, Role.ADMIN), outcome)
			return { resolved: true }
		}),

	/** One dispute with its disputed review, the phase's review history and the thread, as the dispute page shows them. */
	getDispute: reviewRead
		.meta(
			tool(
				"Read one review dispute in full: the maker's note, the thread, the disputed review, every review and hand-in on that phase, staff-only comments, and availableActions (which dispute tools will accept you). id is a dispute id or a submission id.",
				true,
			),
		)
		.input(idInput)
		.handler(({ context, input }) =>
			getDisputeView(input.id, {
				canOverride: hasPermission(context.gate.roles, Permission.OVERRIDE_DECISIONS),
				id: context.gate.user.id,
				isAdmin: hasRole(context.gate.roles, Role.ADMIN),
			}),
		),

	/** The disputes queue as the admin page orders it. Contact details are dropped from the rows, and searched only for the callers who may see them, as on that page. */
	listDisputes: reviewRead
		.meta(
			tool(
				"List review disputes, waiting on staff first. state: open (default), closed or all. waiting narrows open disputes to those awaiting staff or the maker. reviewer is the id of who made the disputed decision ('ari' for none), handler the id of who replied or closed. Page with limit and offset. Open one with review_getDispute.",
				true,
			),
		)
		.input(listDisputesInput)
		.handler(async ({ context, input }) => {
			const { limit, offset, ...filters } = input
			const { roles } = context.gate
			const { rows, summary } = await listDisputes({
				...filters,
				searchContactDetails: hasRole(roles, Role.ADMIN) || hasRole(roles, Role.AUDITOR),
			})
			return {
				items: rows
					.slice(offset, offset + limit)
					.map(({ participantEmail: _email, participantName: _name, participantSlackId: _slackId, ...row }) => ({
						...row,
						createdAt: row.createdAt.toISOString(),
						lastActivityAt: row.lastActivityAt.toISOString(),
						resolvedAt: row.resolvedAt?.toISOString() ?? null,
					})),
				summary,
				total: rows.length,
			}
		}),

	/** Remove an internal timeline comment: its author, or an admin. */
	removeTimelineComment: reviewWrite
		.meta(tool("Remove a staff-only dispute timeline comment by its id: your own, or any if you are an admin."))
		.input(idInput)
		.handler(({ context, input }) =>
			removeTimelineComment(input.id, context.gate.user.id, hasRole(context.gate.roles, Role.ADMIN)),
		),

	/**
	 * A reviewer's reply in a dispute thread.
	 *
	 * The maker is told a reply exists, not the whole thread: the project page is the record. Replying does not close the dispute; a reviewer closes it or sends it back when they are done. Replies are also accepted after the dispute is closed, for late clarification in the thread; they do not reopen it or change its outcome.
	 */
	replyToDispute: reviewWrite
		.meta(
			tool(
				"Reply to the maker in a dispute thread. id is the dispute id. The maker is notified. Does not close the dispute.",
			),
		)
		.input(disputeMessageSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			// The maker's side of this thread is rate-limited because every reply pings someone; the staff side pings the maker, so it carries the same limit.
			assertNotRateLimited(`dispute-message:${context.gate.user.id}`)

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
		.meta(
			tool(
				"Settle an open dispute by turning a rejection into a return for changes. id is the dispute id. reason is sent to the maker as the review comment, and they get a week to resubmit.",
			),
		)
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
	sendDisputeBack: overrideWrite
		.meta(
			tool(
				"Uphold an open dispute: undo the decision and send the same hand-in back for a fresh review. id is the dispute id.",
			),
		)
		.input(idInput)
		.handler(async ({ context, input }) => {
			await sendDisputedPhaseBack(
				input.id,
				context.gate.user.id,
				context.gate.user.email,
				hasRole(context.gate.roles, Role.ADMIN),
			)
			return { sentBack: true }
		}),
}
