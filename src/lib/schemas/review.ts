import { z } from "zod"
import { MAX_APPROVED_HOURS } from "@/lib/config/program"
import { TIER_IDS } from "@/lib/config/tiers"
import { ReviewResult } from "@/lib/enums"
import { paginationQuery } from "@/lib/pagination"
import { boundedText, cuid, phaseSchema } from "@/lib/schemas/common"
import { MAX_SESSION_HOURS } from "@/lib/schemas/session"

const tierSchema = z
	.number()
	.int()
	.refine(n => (TIER_IDS as readonly number[]).includes(n), {
		message: `Tier must be one of ${TIER_IDS.join(", ")}`,
	})

/**
 * A discriminated union rather than one flat object with an `if`: it makes "comments are mandatory unless you are approving" a type-level fact, and it makes the tier required exactly where it is meaningful.
 */
export const decisionSchema = z.discriminatedUnion("result", [
	z
		.object({
			/** Why the approved hours are below the claim, for the Airtable `Justification - Deflation Justification` column. Ari sends the same thing as `justification.deflation_reason`; without it that column quotes the internal note. */
			deflationReason: boundedText(2000).optional(),
			feedback: boundedText(8000).default(""),
			grantUsdOverride: z.number().int().min(0).max(500).optional(),
			hoursOverride: z.number().min(0).max(MAX_APPROVED_HOURS).optional(),
			/** The account the review screen composes in Fabricate's format, for `Optional - Override Hours Spent Justification`. The server appends the sign-off. Absent from a decision made by an older page, which leaves that column to the formula. */
			justification: boundedText(20_000).optional(),
			/** A whole-project deflation's time (see `SubmissionReview.projectHours`). On an approval it is the hours override, and `deflationReason` says what was cut. */
			projectHours: z.number().min(0).max(MAX_APPROVED_HOURS).optional(),
			reason: boundedText(8000).optional(),
			/** This follows the reviewer taking back their decision on this hand-in (the `takeBack` route), so the maker is told what it replaces. */
			replaced: z.literal(true).optional(),
			result: z.literal(ReviewResult.APPROVED),
			/** Replace the reviewer's own standing decision on this ship with this one (see `takeBackDecision`). */
			takeBack: z.literal(true).optional(),
			/** The reviewer's account of what the maker built, for the Airtable `Justification - Specific Technical Features` column. Ari sends the same thing as `justification.technical_features`. */
			technicalFeatures: boundedText(2000).optional(),
			/** Required when approving a design; ignored on a build. */
			tier: tierSchema.optional(),
		})
		.strict(),
	z
		.object({
			/** A whole-project deflation made before returning, kept so the resubmission can start from it. */
			deflationReason: boundedText(2000).optional(),
			feedback: boundedText(8000, 1),
			projectHours: z.number().min(0).max(MAX_APPROVED_HOURS).optional(),
			reason: boundedText(8000).optional(),
			replaced: z.literal(true).optional(),
			result: z.literal(ReviewResult.RETURNED),
			takeBack: z.literal(true).optional(),
		})
		.strict(),
	z
		.object({
			feedback: boundedText(8000, 1),
			reason: boundedText(8000, 1),
			replaced: z.literal(true).optional(),
			result: z.literal(ReviewResult.REJECTED),
			takeBack: z.literal(true).optional(),
		})
		.strict(),
])

export const hoursDecisionSchema = z
	.object({
		decisions: z
			.array(
				z.discriminatedUnion("kind", [
					z
						.object({
							comments: boundedText(2000).optional(),
							hoursApproved: z.number().min(0).max(MAX_SESSION_HOURS),
							id: cuid,
							kind: z.literal("session"),
						})
						.strict(),
					z
						.object({
							// Matches the decision override ceiling, so per-source approvals cannot exceed what a decision-level override allows.
							hoursApproved: z.number().min(0).max(MAX_APPROVED_HOURS),
							id: cuid,
							kind: z.literal("hackatime"),
						})
						.strict(),
				]),
			)
			.min(1)
			// Reviewers approve a whole project's hours in one pass, so this is batched; the bound stops a pathological payload.
			.max(100),
	})
	.strict()

// Extends rather than restates: this route used to spell its own cursor and limit, and its cursor lacked the `.min(1)` every other paged route has – an empty-string cursor parsed here and nowhere else.
export const reviewQueueQuery = paginationQuery.extend({
	phase: phaseSchema.optional(),
	theme: z.string().optional(),
})

export const overrideSchema = z.object({ phase: phaseSchema, reason: boundedText(2000, 1) }).strict()

/** A note or flag from the review screen (see `ReviewNote`). The ship it is written from says which project and maker it is about. */
export const reviewNoteSchema = z
	.object({
		body: boundedText(8000, 1),
		/** A flag is always on the project. */
		flag: z.boolean().default(false),
		/** Ignored: every note is on the project. Still accepted so a review screen opened before that change can save. */
		subject: z.enum(["ship", "project", "maker"]).optional(),
		submissionId: cuid,
	})
	.strict()

/** Re-deflating journal entries or a whole-project time on a decision that still stands, or switching between the two (see `adjustDecidedHours`). */
export const adjustHoursSchema = z
	.object({
		entries: z
			.array(
				z
					.object({
						comments: boundedText(2000).optional(),
						hoursApproved: z.number().min(0).max(MAX_SESSION_HOURS),
						id: cuid,
					})
					.strict(),
			)
			.max(200)
			.default([]),
		/** Linked Hackatime projects' counted hours, re-deflated alongside the journal. */
		hackatime: z
			.array(z.object({ hoursApproved: z.number().min(0).max(MAX_APPROVED_HOURS), id: cuid }).strict())
			.max(50)
			.default([]),
		/** A whole-project time and its account; null goes back to the entries' total, and leaving it out keeps the decision's mode. */
		project: z
			.object({ hours: z.number().min(0).max(MAX_APPROVED_HOURS), note: boundedText(2000, 1) })
			.strict()
			.nullable()
			.optional(),
	})
	.strict()
	.refine(body => body.entries.length > 0 || body.hackatime.length > 0 || body.project !== undefined, {
		message: "Nothing to adjust",
	})
