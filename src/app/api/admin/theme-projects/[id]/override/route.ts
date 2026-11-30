import { after } from "next/server"
import { z } from "zod"
import { mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusFor } from "@/lib/airtable/sync-labels"
import { fail, ok, parseBody } from "@/lib/api"
import { PhaseStatus } from "@/lib/enums"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { notifyReviewOutcome } from "@/lib/notifications"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { reopenPhase, unapprovePhase } from "@/lib/review-reversal"
import { sanitize } from "@/lib/sanitize"
import { overrideSchema } from "@/lib/schemas/review"

interface Params {
	params: Promise<{ id: string }>
}

const bodySchema = overrideSchema.extend({
	action: z.enum(["unapprove", "reopen"]),
})

/**
 * Reversing a decision.
 *
 * Un-approving reconciles the project's credit to zero rather than writing a compensating "reversal" kind, so the balance lands exactly where it started and re-approving later cannot double-pay.
 *
 * Both actions leave the phase on "needs changes", which is the one state a maker is expected to go and act on, so both tell them and both grant them a week to act with (`grantExtension`). The notification and the extension are here rather than inside `unapprovePhase`/`reopenPhase` because Ari's own revert calls them on its way back to "in review" – a transient state the maker never holds – and one message, and one week, per real change is the whole point.
 */
export const POST = withWritePermission(
	Permission.OVERRIDE_DECISIONS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params

		const parsed = await parseBody(req, bodySchema)
		if (parsed.error) return parsed.error
		const { action, phase, reason } = parsed.data

		// Same rule as the other admin actions on a project: an admin cannot reverse a decision on their own work, which would also hand them a week's extension on it.
		const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id }).select("userId").first()
		if (!project) return fail("NOT_FOUND", "Project not found")
		if (project.userId === gate.user.id) return fail("FORBIDDEN", "You cannot override a decision on your own project")

		const note = sanitize(reason)
		if (action === "unapprove")
			await unapprovePhase(id, phase, gate.user.id, gate.user.email, note, { grantExtension: true })
		else await reopenPhase(id, phase, gate.user.id, gate.user.email, note, { grantExtension: true })

		// After the response: the reversal has already committed, and a Slack or Airtable outage must not fail an admin's action.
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

		return ok({ ok: true })
	},
)
