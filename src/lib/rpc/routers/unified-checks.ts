import { z } from "zod"
import { Permission } from "@/lib/permissions"
import { VERDICTS } from "@/lib/review-checks/results"
import { applyAiDeflation, markCheck, redoCheck, restoreDeflation } from "@/lib/review-checks/store"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { cuid, idInput } from "@/lib/schemas/common"

const unifiedWrite = writePermissionProcedure(Permission.REVIEW_UNIFIED)
const draftKind = z.enum(["features", "deflation"])

/** Claude's technical features and deflation drafts at T2: admin-only, like the page that shows them (see lib/review-checks). */
export const unifiedChecksRouter = {
	applyAiDeflation: unifiedWrite
		.input(idInput)
		.handler(({ context, input }) => applyAiDeflation(context.gate, input.id)),

	markReviewCheck: unifiedWrite
		.input(z.object({ id: cuid, kind: draftKind, verdict: z.enum(VERDICTS).nullable() }).strict())
		.handler(async ({ context, input }) => {
			await markCheck(context.gate, input.id, input.kind, input.verdict)
			return { ok: true }
		}),

	redoReviewCheck: unifiedWrite
		.input(z.object({ id: cuid, kind: draftKind }).strict())
		.handler(async ({ context, input }) => {
			await redoCheck(context.gate, input.id, input.kind)
			return { ok: true }
		}),

	restoreDeflation: unifiedWrite
		.input(idInput)
		.handler(({ context, input }) => restoreDeflation(context.gate, input.id)),
}
