import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { Phase, ReviewResult } from "@/lib/enums"
import { paginationQuery } from "@/lib/pagination"
import { Permission } from "@/lib/permissions"
import { listPastReviews } from "@/lib/queries/review-history"
import { reviewViewerFor } from "@/lib/review-platform/viewer"
import { permissionProcedure } from "@/lib/rpc/server"
import { boundedText, cuid } from "@/lib/schemas/common"

const pastReviewsQuery = paginationQuery
	.extend({
		from: z.iso.datetime({ offset: true }).optional().describe("Only decisions made at or after this time."),
		makerId: cuid.optional().describe("The user id of the project's maker."),
		mine: z.boolean().default(false).describe("Only decisions made by you."),
		phase: z.enum(Phase).optional(),
		projectId: cuid.optional(),
		q: boundedText(200).optional().describe("Matches the project title or the maker's name."),
		result: z.enum(ReviewResult).optional(),
		reviewer: boundedText(200).optional().describe("Matches the reviewer's name."),
		state: z
			.enum(["reversed", "standing"])
			.optional()
			.describe("standing: still in force. reversed: undone, taken back or replaced. Leave out for both."),
		submissionId: cuid.optional(),
		to: z.iso.datetime({ offset: true }).optional().describe("Only decisions made before this time."),
	})
	.strict()

export const reviewHistoryRouter = {
	/** Past review decisions across every project, for the admin page and for agents that would otherwise have to read the database. */
	listPastReviews: permissionProcedure(Permission.REVIEW_SUBMISSIONS)
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					"List past review decisions, newest first, including ones later reversed. Filter by project, submission, maker, reviewer, result, phase, state or date. Each item has the message sent to the maker, the internal note, the approved hours, tier and grant, and who decided it. awaitingT2 means the maker has not been told yet. Your own projects are left out. Pass nextCursor back as cursor for the next page.",
			}),
		)
		.input(pastReviewsQuery)
		.handler(async ({ context, input }) => {
			const { cursor, from, limit, to, ...filters } = input
			const page = await listPastReviews(
				{ ...filters, ...(from ? { from: new Date(from) } : {}), ...(to ? { to: new Date(to) } : {}) },
				{ cursor, limit },
				reviewViewerFor(context.gate),
			)
			return {
				...page,
				items: page.items.map(({ createdAt, reversedAt, ...review }) => ({
					...review,
					createdAt: createdAt.toISOString(),
					reversedAt: reversedAt?.toISOString() ?? null,
				})),
			}
		}),
}
