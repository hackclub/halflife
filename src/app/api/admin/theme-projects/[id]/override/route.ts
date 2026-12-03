import { after } from "next/server"
import { z } from "zod"
import { mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusFor } from "@/lib/airtable/sync-labels"
import { fail, ok, parseBody } from "@/lib/api"
import { HcbGrantCardStatus, Phase, PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { cancelGrantCard } from "@/lib/grant-card-actions"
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
	/** A design whose grant has already gone out: `keep` takes back only the coins and leaves the grant with the maker until the design is approved again; `cancel` also cancels the card grant on HCB. */
	grant: z.enum(["keep", "cancel"]).optional(),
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
		const { action, grant, phase, reason } = parsed.data
		if (grant && (action !== "unapprove" || phase !== Phase.DESIGN))
			return fail("VALIDATION_FAILED", "Only a design un-approval carries a grant")

		// Same rule as the other admin actions on a project: an admin cannot reverse a decision on their own work, which would also hand them a week's extension on it.
		const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id }).select("userId").first()
		if (!project) return fail("NOT_FOUND", "Project not found")
		if (project.userId === gate.user.id) return fail("FORBIDDEN", "You cannot override a decision on your own project")

		const note = sanitize(reason)
		if (action === "unapprove")
			await unapprovePhase(id, phase, gate.user.id, gate.user.email, note, {
				grant,
				grantExtension: true,
			})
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

		// Cancelled after the un-approval commits, not before: a cancel that went through ahead of an un-approval that then refused would leave an approved design with no grant, and the card batch would pay it again. This way a failed cancel leaves the grant kept, which the admin is told.
		if (grant === "cancel") {
			const cards = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId: id })
				.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
				.select("id")
				.all()
			for (const card of cards)
				try {
					await cancelGrantCard(card.id, gate.user)
				} catch (err) {
					const why = err instanceof HttpError ? err.message : "HCB did not answer"
					return fail(
						"CONFLICT",
						`The design was un-approved and its coins taken back, but the grant could not be cancelled, so the maker still has it: ${why}. Cancel it on the Grant cards page`,
					)
				}

			// The grant is gone, so its terms no longer hold the next approval, and a project that spent nothing of it is not funded any more (which is what lets it be deleted). Spend that did happen keeps the mark, and the next card is netted against it. Conditional on the design still being un-approved, so a re-approval in the meantime keeps its own terms.
			const cancelled = await db.orm.public.HcbGrantCard.where({
				phase: Phase.DESIGN,
				status: HcbGrantCardStatus.CANCELED,
				themeProjectId: id,
			})
				.select("spentCents")
				.all()
			const spent = cancelled.some(card => (card.spentCents ?? 0) > 0)
			await db.orm.public.ThemeProject.where({ id })
				.where(row => row.designStatus.neq(PhaseStatus.approved))
				.updateAll({ grantUsd: null, tier: null, ...(spent ? {} : { grantEmittedAt: null }) })
		}

		return ok({ ok: true })
	},
)
