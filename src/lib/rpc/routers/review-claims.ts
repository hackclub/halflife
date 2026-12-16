import { AuditAction } from "@/lib/audit"
import { MAX_LIVE_CLAIMS_PER_REVIEWER } from "@/lib/config/review-goal"
import { HttpError } from "@/lib/errors"
import { Permission } from "@/lib/permissions"
import { claimSubmission, releaseClaim } from "@/lib/review-claims"
import { logGateAudit } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { idInput } from "@/lib/schemas/common"

const reviewWrite = writePermissionProcedure(Permission.REVIEW_SUBMISSIONS)

export const reviewClaimsRouter = {
	/** Claim a ship for review. */
	claim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		const result = await claimSubmission(input.id, context.gate.user.id)
		if (!result.ok && "capped" in result)
			throw new HttpError(
				"CONFLICT",
				`You already hold ${MAX_LIVE_CLAIMS_PER_REVIEWER} live claims. Decide one or hand one back before claiming another ship.`,
			)
		if (!result.ok)
			throw new HttpError(
				"CLAIMED_BY_OTHER",
				`${result.heldByName ?? "Another reviewer"} is reviewing this until ${result.expiresAt.toISOString()}`,
				{ expiresAt: result.expiresAt, heldBy: result.heldBy },
			)

		await logGateAudit(context.gate, {
			action: AuditAction.REVIEW_CLAIM,
			metadata: { expiresAt: result.expiresAt.toISOString() },
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { expiresAt: result.expiresAt.toISOString() }
	}),
	/** Hand a claim back. */
	releaseClaim: reviewWrite.input(idInput).handler(async ({ context, input }) => {
		await releaseClaim(input.id, context.gate.user.id)

		await logGateAudit(context.gate, {
			action: AuditAction.REVIEW_RELEASE,
			targetId: input.id,
			targetType: "PhaseSubmission",
		})

		return { ok: true }
	}),
}
