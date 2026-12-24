import { after } from "next/server"
import { z } from "zod"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import { Permission } from "@/lib/permissions"
import { assertNotRateLimited, loadReviewableProject } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { idInput } from "@/lib/schemas/common"
import { isSporkConfigured, SPORK_VERDICTS, screenWithSpork, setSporkVerdict } from "@/lib/telescreen"

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)

const sporkBodySchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("run") }),
	z.object({ action: z.literal("verdict"), verdict: z.enum(SPORK_VERDICTS).nullable() }),
])

export const reviewTelescreenRouter = {
	/**
	 * The review screen's Spork card: screen the repo again, after the response because a big STEP model takes minutes, or mark the flag real or false (null clears the mark).
	 *
	 * Held to the review screen's rules: REVIEW_SUBMISSIONS, and a 404 for your own work.
	 */
	sporkAction: reviewWrite.input(idInput.and(sporkBodySchema)).handler(async ({ context, input }) => {
		const { id, ...body } = input
		const project = await loadReviewableProject(id, context.gate.user.id)

		if (body.action === "verdict") {
			await setSporkVerdict(project.id, body.verdict, displayName(context.gate.user, "Reviewer"))
			return { ok: true }
		}
		if (!isSporkConfigured()) throw new HttpError("NOT_CONFIGURED", "Spork isn't set up. Add SPORK_API_KEY first.")
		assertNotRateLimited(`spork-run:${context.gate.user.id}`)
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
