import { z } from "zod"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { Permission } from "@/lib/permissions"
import { claimSubmission, releaseClaim } from "@/lib/review-claims"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)

const idInput = z.object({ id: cuid }).strict()

export const reviewClaimsRouter = {
	/** Claim a ship for review. */
	claim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		const result = await claimSubmission(input.id, context.gate.user.id)
		if (!result.ok)
			throw new HttpError(
				"CLAIMED_BY_OTHER",
				`${result.heldByName ?? "Another reviewer"} is reviewing this until ${result.expiresAt.toISOString()}`,
				{ expiresAt: result.expiresAt, heldBy: result.heldBy },
			)

		await logAudit({
			action: AuditAction.REVIEW_CLAIM,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			metadata: { expiresAt: result.expiresAt.toISOString() },
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { expiresAt: result.expiresAt.toISOString() }
	}),
	/** Hand a claim back. */
	releaseClaim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		await releaseClaim(input.id, context.gate.user.id)

		await logAudit({
			action: AuditAction.REVIEW_RELEASE,
			actorEmail: context.gate.user.email,
			actorId: context.gate.user.id,
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { ok: true }
	}),
}
