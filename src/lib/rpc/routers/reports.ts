import { rateLimitedInMemory } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { lockKey } from "@/lib/locks"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { maybeAutoHideReportedContent } from "@/lib/report-takedown"
import { REPORT_TARGET_LABELS } from "@/lib/reports"
import { writeProcedure } from "@/lib/rpc/server"
import { createReportSchema } from "@/lib/schemas/report"

/**
 * A participant flagging a reel, reel comment, project, user or devlog for staff.
 *
 * A report is never a permanent takedown on its own, but once enough distinct people have an open report on one reel or comment, that row leaves the feed until staff restore it. The row and the takedown decision share one transaction, serialised on the target, and the in-memory rate limit rides along as the route carried it.
 */

export const reportsRouter = {
	create: writeProcedure.input(createReportSchema).handler(async ({ context, input }) => {
		const { details, reason, target, targetId } = input

		if (rateLimitedInMemory(`report:${context.gate.user.id}`, 10, 60_000))
			throw new HttpError("RATE_LIMITED", "Slow down a second, then try again.")

		const label = REPORT_TARGET_LABELS[target].toLowerCase()

		let authorId: string | null = null
		if (target === "REEL") {
			const post = await db.orm.public.Post.whereUnique({ id: targetId })
				.select("deletedAt", "hiddenAt", "userId")
				.first()
			if (!post || post.deletedAt) throw new HttpError("NOT_FOUND", "That reel no longer exists")
			if (post.hiddenAt) throw new HttpError("CONFLICT", "That reel was already taken down")
			authorId = post.userId
		} else if (target === "REEL_COMMENT") {
			const comment = await db.orm.public.PostComment.whereUnique({ id: targetId })
				.select("deletedAt", "hiddenAt", "userId")
				.first()
			if (!comment || comment.deletedAt) throw new HttpError("NOT_FOUND", "That comment no longer exists")
			if (comment.hiddenAt) throw new HttpError("CONFLICT", "That comment was already taken down")
			authorId = comment.userId
		} else if (target === "PROJECT") {
			const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: targetId }).select("userId").first()
			if (!project) throw new HttpError("NOT_FOUND", "That project no longer exists")
			authorId = project.userId
		} else if (target === "USER") {
			const user = await db.orm.public.User.whereUnique({ id: targetId }).select("id").first()
			if (!user) throw new HttpError("NOT_FOUND", "That user no longer exists")
			authorId = user.id
		} else {
			const session = await db.orm.public.WorkSession.where({ deletedAt: null, id: targetId })
				.where(entry => entry.themeProject.some(owner => owner.deletedAt.isNull()))
				.include("themeProject", project => project.select("userId"))
				.first()
			if (!session?.themeProject) throw new HttpError("NOT_FOUND", "That entry no longer exists")
			authorId = session.themeProject.userId
		}

		if (authorId === context.gate.user.id) throw new HttpError("CONFLICT", `You cannot report your own ${label}`)

		const field =
			target === "REEL"
				? { postId: targetId }
				: target === "REEL_COMMENT"
					? { commentId: targetId }
					: target === "PROJECT"
						? { themeProjectId: targetId }
						: target === "USER"
							? { targetUserId: targetId }
							: { workSessionId: targetId }
		const dupe = await db.orm.public.ContentReport.where({
			reporterId: context.gate.user.id,
			status: "OPEN",
			target,
			...field,
		})
			.select("id")
			.first()
		if (dupe) throw new HttpError("CONFLICT", `You have already reported this ${label}. Staff will take a look`)

		const targetType =
			target === "REEL"
				? "Post"
				: target === "REEL_COMMENT"
					? "PostComment"
					: target === "PROJECT"
						? "ThemeProject"
						: target === "USER"
							? "User"
							: "WorkSession"

		const settings = await getProgramSettings()
		let report: { id: string }
		let autoTakedown: Awaited<ReturnType<typeof maybeAutoHideReportedContent>> = null
		try {
			const result = await db.transaction(async tx => {
				await lockKey(tx, `report:${target}:${targetId}`)
				const created = await tx.orm.public.ContentReport.create({
					details: details?.trim() ? details.trim() : null,
					reason,
					reporterId: context.gate.user.id,
					target,
					...field,
				})
				const auto = await maybeAutoHideReportedContent(tx, target, targetId, settings.autoTakedownReportThreshold)
				return { auto, created }
			})
			report = result.created
			autoTakedown = result.auto
		} catch (err) {
			if (isUniqueViolation(err))
				throw new HttpError("CONFLICT", `You have already reported this ${label}. Staff will take a look`)
			throw err
		}

		await logAudit({
			action: AuditAction.USER_CREATE_REPORT,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { reason, reportId: report.id },
			targetId,
			targetType,
		})

		if (autoTakedown?.hidden)
			await logAudit({
				action: target === "REEL" ? AuditAction.SYSTEM_AUTO_HIDE_POST : AuditAction.SYSTEM_AUTO_HIDE_COMMENT,
				metadata: {
					openReportCount: autoTakedown.openReportCount,
					reportId: report.id,
					threshold: autoTakedown.threshold,
				},
				targetId,
				targetType,
			})

		return { hidden: autoTakedown?.hidden ?? false, reported: true }
	}),
}
