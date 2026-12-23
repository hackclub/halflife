import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { UNIFIED_EDITABLE } from "@/lib/airtable/unified-overrides"
import { Permission } from "@/lib/permissions"
import { saveUnifiedReview } from "@/lib/review-platform/unified"
import { reviewClaimsRouter } from "@/lib/rpc/routers/review-claims"
import { reviewDecisionsRouter } from "@/lib/rpc/routers/review-decisions"
import { reviewDisputesRouter } from "@/lib/rpc/routers/review-disputes"
import { reviewHistoryRouter } from "@/lib/rpc/routers/review-history"
import { reviewHoursRouter } from "@/lib/rpc/routers/review-hours"
import { reviewNotesRouter } from "@/lib/rpc/routers/review-notes"
import { reviewTelescreenRouter } from "@/lib/rpc/routers/review-telescreen"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { boundedText, cuid } from "@/lib/schemas/common"

/**
 * The review screen's writes: claims, hours, decisions, notes, disputes, reversals and the Telescreen cards.
 *
 * Every handler is the route body it replaces, moved verbatim – same permission gate, same input schema, same library call, same audit, same `after()` publishing (the RPC handler runs in the same request, so `after()` behaves as it did). What changed is only the transport: the client calls these as typed procedures instead of posting to string URLs through the old cast-everything helper in `components/review/api`.
 *
 * Each group of procedures lives in its own sibling router (`review-notes`, `review-claims`, `review-hours`, `review-decisions`, `review-telescreen`, and `review-disputes` before them), spread in below; this file keeps only the unified save, which sits with the T2 screen it serves.
 *
 * Reads stay REST for now: the queue page is server-rendered, the submission detail GET's only browser caller is the offline sync, and everything under `reviews/[id]/files` is cached by exact URL by the offline service worker or serves binary content.
 *
 * Release and the autosaved hours write are also called with fetch `keepalive` from unmount cleanup; the client routes those two through a keepalive link (see `lib/rpc/client`), which is why they are separate procedures rather than flags.
 */

const unifiedWrite = writePermissionProcedure(Permission.REVIEW_UNIFIED)

/** `saveUnified` with the guidance an agent needs: `fields` keys are Airtable column names, which the record schema cannot say. */
const unifiedSave = unifiedWrite.meta(
	mcp.tool({
		description:
			"Save T2 fields on one website submission and/or approve it. `fields` is keyed by Airtable column name (only editable columns are accepted); setting `approve` also submits the row to Unified YSWS.",
	}),
)

const unifiedBodySchema = z
	.object({
		approve: z.boolean().default(false),
		// Key count capped at the columns the save can write: values are bounded, but an unbounded record would
		// let one request carry thousands of 20,000-char cells past every other bound.
		fields: z
			.record(z.string(), boundedText(20_000))
			.refine(fields => Object.keys(fields).length <= UNIFIED_EDITABLE.length, "Too many fields")
			.default({}),
		id: cuid,
		screenshots: z.array(boundedText(2000)).max(20).default([]),
	})
	.strict()

export const reviewRouter = {
	...reviewNotesRouter,
	...reviewHoursRouter,
	...reviewClaimsRouter,
	...reviewDisputesRouter,
	...reviewDecisionsRouter,
	...reviewTelescreenRouter,
	...reviewHistoryRouter,

	/**
	 * T2: save an admin's fields for a website approval and write them to its Airtable row, or approve it, which also ticks `Automation - Submit to Unified YSWS`.
	 *
	 * REVIEW_UNIFIED is ADMIN's alone. The rules beyond it – not your own project, not one already sent – are enforced by `saveUnifiedReview`.
	 */
	saveUnified: unifiedSave.input(unifiedBodySchema).handler(({ context, input }) => {
		const { id, ...data } = input
		return saveUnifiedReview(id, context.gate.user.id, data)
	}),
}
