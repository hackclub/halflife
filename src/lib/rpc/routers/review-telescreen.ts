import { after } from "next/server"
import { z } from "zod"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import { hasRole, Permission, Role } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"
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

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)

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

export const reviewTelescreenRouter = {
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
