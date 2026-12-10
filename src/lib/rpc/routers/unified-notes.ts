import { z } from "zod"
import { Permission } from "@/lib/permissions"
import { UNIFIED_NOTE_KIND_IDS } from "@/lib/review-platform/types"
import { addUnifiedNote, deleteUnifiedNote, setUnifiedNoteResolved } from "@/lib/review-platform/unified-notes"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { boundedText, cuid } from "@/lib/schemas/common"

const unifiedWrite = writePermissionProcedure(Permission.REVIEW_UNIFIED)

/** T2's notes on approvals waiting to be sent on: admin-only, and never part of what goes to Airtable (see lib/review-platform/unified-notes). */
export const unifiedNotesRouter = {
	addUnifiedNote: unifiedWrite
		.input(z.object({ body: boundedText(4000, 1), kind: z.enum(UNIFIED_NOTE_KIND_IDS), reviewId: cuid }).strict())
		.handler(({ context, input }) =>
			addUnifiedNote(input.reviewId, context.gate.user.id, { body: sanitize(input.body), kind: input.kind }),
		),

	deleteUnifiedNote: unifiedWrite.input(z.object({ id: cuid }).strict()).handler(async ({ context, input }) => {
		await deleteUnifiedNote(input.id, context.gate.user.id)
		return { ok: true }
	}),

	resolveUnifiedNote: unifiedWrite
		.input(z.object({ id: cuid, resolved: z.boolean() }).strict())
		.handler(async ({ context, input }) => {
			await setUnifiedNoteResolved(input.id, context.gate.user.id, input.resolved)
			return { ok: true }
		}),
}
