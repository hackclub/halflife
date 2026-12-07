import { fail, ok, parseBody, rateLimitedInMemory } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { withWriteSession } from "@/lib/guards"
import { lockKey } from "@/lib/locks"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { maybeAutoHideReportedContent } from "@/lib/report-takedown"
import { REPORT_TARGET_LABELS } from "@/lib/reports"
import { createReportSchema } from "@/lib/schemas/report"

export const dynamic = "force-dynamic"

/**
 * A participant flagging a reel, reel comment, project, user or devlog for staff.
 *
 * A report is never a permanent takedown on its own, but it is no longer purely inert either: once
 * enough distinct people have an open report on one reel or comment, that row leaves the feed until
 * staff restore it. The threshold lives in `ProgramSettings.autoTakedownReportThreshold`, where an
 * admin can turn automatic takedown off (0) without a deploy.
 *
 * Because an open report per reporter per row is the most the queue holds, the count cannot be
 * flooded by one person pressing twice.
 */
export const POST = withWriteSession(async (req: Request, { gate }) => {
	const parsed = await parseBody(req, createReportSchema)
	if (parsed.error) return parsed.error
	const { target, targetId, reason, details } = parsed.data

	if (rateLimitedInMemory(`report:${gate.user.id}`, 10, 60_000))
		return fail("RATE_LIMITED", "Slow down a second, then try again.")

	const label = REPORT_TARGET_LABELS[target].toLowerCase()

	// The row has to exist, be live, and be someone else's. Each target reads its own table; the author id is what the self-report and duplicate guards below compare against.
	let authorId: string | null = null
	if (target === "REEL") {
		const post = await db.orm.public.Post.whereUnique({ id: targetId })
			.select("deletedAt", "hiddenAt", "userId")
			.first()
		if (!post || post.deletedAt) return fail("NOT_FOUND", "That reel no longer exists")
		if (post.hiddenAt) return fail("CONFLICT", "That reel was already taken down")
		authorId = post.userId
	} else if (target === "REEL_COMMENT") {
		const comment = await db.orm.public.PostComment.whereUnique({ id: targetId })
			.select("deletedAt", "hiddenAt", "userId")
			.first()
		if (!comment || comment.deletedAt) return fail("NOT_FOUND", "That comment no longer exists")
		if (comment.hiddenAt) return fail("CONFLICT", "That comment was already taken down")
		authorId = comment.userId
	} else if (target === "PROJECT") {
		const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: targetId }).select("userId").first()
		if (!project) return fail("NOT_FOUND", "That project no longer exists")
		authorId = project.userId
	} else if (target === "USER") {
		const user = await db.orm.public.User.whereUnique({ id: targetId }).select("id").first()
		if (!user) return fail("NOT_FOUND", "That user no longer exists")
		authorId = user.id
	} else {
		const session = await db.orm.public.WorkSession.where({ deletedAt: null, id: targetId })
			.where(entry => entry.themeProject.some(owner => owner.deletedAt.isNull()))
			.include("themeProject", project => project.select("userId"))
			.first()
		if (!session?.themeProject) return fail("NOT_FOUND", "That entry no longer exists")
		authorId = session.themeProject.userId
	}

	if (authorId === gate.user.id) return fail("CONFLICT", `You cannot report your own ${label}`)

	// One open report per reporter per row: a second press while staff have not looked yet is a duplicate, not a new report. A decided one may be reported again – something can get worse after it was cleared.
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
	const dupe = await db.orm.public.ContentReport.where({ reporterId: gate.user.id, status: "OPEN", target, ...field })
		.select("id")
		.first()
	if (dupe) return fail("CONFLICT", `You have already reported this ${label}. Staff will take a look`)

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

	// The friendly check above races a second press in flight: the partial unique indexes are the real guard, and their violation reads as the same conflict rather than a 500.
	//
	// The row and the decision to take it down share one transaction, serialised on the target. Without the lock two last reports could each count the open set before the other commits and neither would reach the threshold; with it, the second count sees the first report.
	const settings = await getProgramSettings()
	let report: { id: string }
	let autoTakedown: Awaited<ReturnType<typeof maybeAutoHideReportedContent>> = null
	try {
		const result = await db.transaction(async tx => {
			await lockKey(tx, `report:${target}:${targetId}`)
			const created = await tx.orm.public.ContentReport.create({
				details: details?.trim() ? details.trim() : null,
				reason,
				reporterId: gate.user.id,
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
			return fail("CONFLICT", `You have already reported this ${label}. Staff will take a look`)
		throw err
	}

	await logAudit({
		action: AuditAction.USER_CREATE_REPORT,
		actorEmail: gate.user.email,
		actorId: gate.user.id,
		metadata: { reason, reportId: report.id },
		targetId,
		targetType,
	})

	if (autoTakedown?.hidden) {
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
	}

	return ok({ hidden: autoTakedown?.hidden ?? false, reported: true }, { status: 201 })
})
