import { z } from "zod"
import { cancelGrantCard, reconcileGrantCard } from "@/lib/grant-card-actions"
import { createGrantCardBatch } from "@/lib/grant-card-batch"
import { createGrantCardExportBatch } from "@/lib/grant-card-export"
import { processCardGrantBatch } from "@/lib/grant-card-process"
import { Permission } from "@/lib/permissions"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { grantCardBatchSchema, grantCardExportSchema, grantCardProcessSchema } from "@/lib/schemas/admin"
import { cuid } from "@/lib/schemas/common"

/**
 * The admin grant-card writes the grants console drives from the browser.
 *
 * Only the calls a client actually makes live here: freezing a preview into a batch, processing the next chunk of one, and freezing a preview into an import file. The reads behind the same pages (preview, batch detail, export history, CSV download) have no fetch caller – the server pages read the same library functions directly – so they stay where they are rather than growing dead procedures; cancel and reconcile ride the generic `ActionButton` and migrate with it, not before it.
 *
 * Every procedure carries the write-permission gate its route carried, takes the route's own input schema, and returns the library function's result typed by inference (the two creates also declare an output schema, because the client validates exactly those shapes today and the schema costs one line). The fingerprint re-validation inside the library functions is untouched: a stale confirmation still refuses rather than issuing a different set.
 */

const manageCredit = writePermissionProcedure(Permission.MANAGE_CREDIT)

export const grantCardsRouter = {
	/** Cancel a live card grant and return its remaining balance to the organisation. */
	cancelCard: manageCredit
		.input(z.object({ id: cuid }).strict())
		.handler(({ context, input }) =>
			cancelGrantCard(input.id, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/** Freeze a preview into a batch of pending card grants. */
	createBatch: manageCredit
		.input(grantCardBatchSchema)
		.output(z.object({ batchId: z.string(), totalCents: z.number() }))
		.handler(({ context, input }) =>
			createGrantCardBatch({
				admin: { email: context.gate.user.email, id: context.gate.user.id },
				fingerprint: input.fingerprint,
			}),
		),

	/** Freeze a preview into an import file. */
	createExport: manageCredit
		.input(grantCardExportSchema)
		.output(z.object({ batchId: z.string(), csv: z.string(), filename: z.string(), totalCents: z.number() }))
		.handler(({ context, input }) =>
			createGrantCardExportBatch({
				admin: { email: context.gate.user.email, id: context.gate.user.id },
				fingerprint: input.fingerprint,
			}),
		),

	/**
	 * Process the next chunk of a batch.
	 *
	 * One call is one chunk, as it was over REST: the client loops until `remaining` reaches zero, each call is short enough to survive the proxy timeout, and a closed tab leaves a resumable batch rather than half a request.
	 */
	processBatch: manageCredit.input(grantCardProcessSchema.extend({ id: cuid })).handler(({ context, input }) =>
		processCardGrantBatch({
			admin: { email: context.gate.user.email, id: context.gate.user.id },
			batchId: input.id,
			limit: input.limit,
		}),
	),

	/** Ask HCB whether an ambiguous attempt actually created a grant. */
	reconcileCard: manageCredit
		.input(z.object({ id: cuid }).strict())
		.handler(({ context, input }) =>
			reconcileGrantCard(input.id, { email: context.gate.user.email, id: context.gate.user.id }),
		),
}
