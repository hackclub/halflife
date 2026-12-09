import { z } from "zod"
import { AuditAction, logAudit } from "@/lib/audit"
import { hideComment, hidePost, restoreComment, restorePost } from "@/lib/feed"
import { Permission } from "@/lib/permissions"
import { decideReport } from "@/lib/report-decisions"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"
import { moderatePostSchema } from "@/lib/schemas/feed"

/**
 * Feed moderation: closing reports, and hiding or restoring reels and comments.
 *
 * Taking something down stays a separate action from closing its report, as it was on the routes: resolving a report says a violation happened, hiding is what removes it.
 */

const manageFeed = writePermissionProcedure(Permission.MANAGE_FEED)
const idInput = z.object({ id: cuid }).strict()

export const adminModerationRouter = {
	/** Close a report as no violation. */
	dismissReport: manageFeed
		.input(idInput)
		.handler(async ({ context, input }) => decideReport(context.gate, input.id, "DISMISSED")),

	/** Hide a comment, with the reason recorded for the maker. */
	hideComment: manageFeed.input(moderatePostSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		await hideComment(input.id, context.gate.user.id, input.reason)

		await logAudit({
			action: AuditAction.ADMIN_HIDE_COMMENT,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { reason: input.reason },
			targetId: input.id,
			targetType: "PostComment",
		})

		return { hidden: true }
	}),

	/** Hide a reel, with the reason recorded for the maker. */
	hidePost: manageFeed.input(moderatePostSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		await hidePost(input.id, context.gate.user.id, input.reason)

		await logAudit({
			action: AuditAction.ADMIN_HIDE_POST,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { reason: input.reason },
			targetId: input.id,
			targetType: "Post",
		})

		return { hidden: true }
	}),

	/** Close a report as reviewed. Taking the thing down stays a separate action. */
	resolveReport: manageFeed
		.input(idInput)
		.handler(async ({ context, input }) => decideReport(context.gate, input.id, "RESOLVED")),

	/** Put a hidden comment back. */
	restoreComment: manageFeed.input(idInput).handler(async ({ context, input }) => {
		await restoreComment(input.id)

		await logAudit({
			action: AuditAction.ADMIN_RESTORE_COMMENT,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			targetId: input.id,
			targetType: "PostComment",
		})

		return { restored: true }
	}),

	/** Put a hidden reel back. */
	restorePost: manageFeed.input(idInput).handler(async ({ context, input }) => {
		await restorePost(input.id)

		await logAudit({
			action: AuditAction.ADMIN_RESTORE_POST,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			targetId: input.id,
			targetType: "Post",
		})

		return { restored: true }
	}),
}
