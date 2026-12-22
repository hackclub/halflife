import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { TimelineCommentTargetKind } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"

/**
 * Staff-only comments pinned to one entry of a dispute timeline: a review decision, a hand-in, a dispute message, the opening note, or the closing line.
 *
 * These are the side discussion among reviewers, never the maker-visible thread: nothing here notifies the maker, and the loaders only fetch rows onto reviewer surfaces. Visibility follows the surfaces themselves (any reviewer who can read the dispute can read its entry comments), as does writing.
 */

/** One entry a comment can be pinned to, by kind and the row's own id. */
export interface TimelineCommentTarget {
	id: string
	kind: TimelineCommentTargetKind
}

const projectOf = (submission: {
	themeProject?: { deletedAt: string | null; id: string; userId: string } | null
}): { deletedAt: string | null; id: string; userId: string } | null => submission.themeProject ?? null

async function targetProject(
	kind: TimelineCommentTargetKind,
	targetId: string,
): Promise<{ deletedAt: string | null; id: string; userId: string } | null> {
	if (kind === TimelineCommentTargetKind.DECISION) {
		const review = await db.orm.public.SubmissionReview.whereUnique({ id: targetId })
			.include("submission", submission =>
				submission
					.select("themeProjectId")
					.include("themeProject", project => project.select("deletedAt", "id", "userId")),
			)
			.first()
		return review?.submission ? projectOf(review.submission) : null
	}
	if (kind === TimelineCommentTargetKind.RESUBMISSION) {
		const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: targetId })
			.include("themeProject", project => project.select("deletedAt", "id", "userId"))
			.first()
		return submission ? projectOf(submission) : null
	}
	if (kind === TimelineCommentTargetKind.DISPUTE_MESSAGE) {
		const message = await db.orm.public.ReviewDisputeMessage.whereUnique({ id: targetId })
			.include("dispute", dispute =>
				dispute.include("submission", submission =>
					submission
						.select("themeProjectId")
						.include("themeProject", project => project.select("deletedAt", "id", "userId")),
				),
			)
			.first()
		return message?.dispute?.submission ? projectOf(message.dispute.submission) : null
	}
	const disputeRow = await db.orm.public.ReviewDispute.whereUnique({ id: targetId })
		.include("submission", submission =>
			submission
				.select("themeProjectId")
				.include("themeProject", project => project.select("deletedAt", "id", "userId")),
		)
		.first()
	return disputeRow?.submission ? projectOf(disputeRow.submission) : null
}

/**
 * Pin a comment to one timeline entry. The entry must exist on a project the author does not own – the same null the review screen gives a reviewer's own work, so a comment cannot be pinned on a project the reviewer has not opened.
 */
export async function addTimelineComment(
	kind: TimelineCommentTargetKind,
	targetId: string,
	authorId: string,
	body: string,
): Promise<{ id: string }> {
	const project = await targetProject(kind, targetId)
	if (!project || project.deletedAt || project.userId === authorId) throw new HttpError("NOT_FOUND", "Entry not found")
	const comment = await db.orm.public.TimelineComment.create({
		authorId,
		body,
		targetId,
		targetKind: kind,
		themeProjectId: project.id,
	})
	return { id: comment.id }
}

/** Remove a comment: its author, or an admin. */
export async function removeTimelineComment(id: string, callerId: string, isAdmin: boolean): Promise<{ id: string }> {
	const comment = await db.orm.public.TimelineComment.whereUnique({ id }).select("authorId").first()
	if (!comment) throw new HttpError("NOT_FOUND", "Comment not found")
	if (comment.authorId !== callerId && !isAdmin)
		throw new HttpError("FORBIDDEN", "Only the comment's author, or an admin, can remove it")
	await db.orm.public.TimelineComment.where({ id }).deleteFirst()
	return { id }
}

/** Every comment on the given entries of one project, oldest first, authors included for their names. */
export function timelineCommentsFor(themeProjectId: string, targets: TimelineCommentTarget[]) {
	if (targets.length === 0) return []
	return db.orm.public.TimelineComment.where(row =>
		and(
			row.themeProjectId.eq(themeProjectId),
			or(...targets.map(target => and(row.targetKind.eq(target.kind), row.targetId.eq(target.id)))),
		),
	)
		.include("author", author => author.select("displayName", "id", "image", "name", "slackId"))
		.orderBy(comment => comment.createdAt.asc())
		.all()
}
