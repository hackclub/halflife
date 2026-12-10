import { z } from "zod"
import { HttpError } from "@/lib/errors"
import { hasPermission, hasRole, Permission, Role } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { cuid } from "@/lib/schemas/common"
import { reviewNoteSchema } from "@/lib/schemas/review"
import { formatDbTimestamp } from "@/lib/time"

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)

const idInput = z.object({ id: cuid }).strict()

export const reviewNotesRouter = {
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
}
