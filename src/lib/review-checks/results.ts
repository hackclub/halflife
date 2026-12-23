import { z } from "zod"

/**
 * What the T2 page's Claude checks keep in `ReviewCheck`, read back through these so a row from an older version of a check is treated as missing rather than shown half-filled. Shared with the client, so nothing here reads the server.
 */

export const REVIEW_CHECK_KINDS = ["features", "deflation", "lapse_watch"] as const
export type ReviewCheckKind = (typeof REVIEW_CHECK_KINDS)[number]

export const VERDICTS = ["good", "bad"] as const
export type CheckVerdict = (typeof VERDICTS)[number]

export const FeaturesResultSchema = z.object({
	claims: z.array(
		z.object({
			claim: z.string(),
			evidence: z.string(),
			status: z.enum(["in_design", "hardware_only", "missing", "unverifiable"]),
		}),
	),
	items: z.array(
		z.object({
			basis: z.enum(["demonstrated", "claimed", "hardware_only"]),
			evidence: z.string(),
			feature: z.string(),
		}),
	),
	line: z.string(),
	/** The commit it read. */
	ref: z.string().nullable(),
	skipped: z.enum(["no_repo", "private"]).nullable(),
})
export type FeaturesResult = z.infer<typeof FeaturesResultSchema>

export const DeflationResultSchema = z.object({
	caps: z.object({ artCutSeconds: z.number(), researchCutSeconds: z.number() }),
	entries: z.array(
		z.object({ approvedSeconds: z.number(), claimedSeconds: z.number(), id: z.string(), note: z.string() }),
	),
	flags: z.array(
		z.object({
			/** Null when the flag is about the whole project. */
			entryId: z.string().nullable(),
			kind: z.enum(["under_reported", "undocumented_work"]),
			note: z.string(),
		}),
	),
	recordings: z.object({ total: z.number(), watched: z.number() }),
	summary: z.string(),
})
export type DeflationResult = z.infer<typeof DeflationResultSchema>

export const WatchSegmentSchema = z.object({
	activity: z.string(),
	detail: z.string(),
	from_s: z.number(),
	this_project: z.enum(["yes", "no", "unclear"]),
	to_s: z.number(),
})
export type WatchSegment = z.infer<typeof WatchSegmentSchema>

export const WatchResultSchema = z.object({
	duration: z.number(),
	/** Claude never accounted for the whole recording, retries included. */
	gaps: z.boolean(),
	segments: z.array(WatchSegmentSchema),
	/** Stretches of 5 minutes or more with nothing changing on screen, in seconds since the recording started. */
	stillRuns: z.array(z.tuple([z.number(), z.number()])),
})
export type WatchResult = z.infer<typeof WatchResultSchema>

export const StoredVerdictSchema = z.object({ at: z.string(), byId: z.string(), verdict: z.enum(VERDICTS) })

/** The reviewer's own deflation, kept while the AI one stands in for it. */
export const StoredAppliedSchema = z.object({
	at: z.string(),
	byId: z.string(),
	previous: z.object({
		entries: z.array(z.object({ hours: z.number().nullable(), id: z.string(), note: z.string().nullable() })),
		justification: z.string().nullable(),
		project: z.object({ hours: z.number(), note: z.string() }).nullable(),
	}),
})
export type StoredApplied = z.infer<typeof StoredAppliedSchema>

interface Stamp {
	at: string
	by: string
}

/** A check as the T2 page shows it. Pending until the review-checks job reaches it. */
export interface CheckView<T> {
	checkedAt: string | null
	error: string | null
	result: T | null
	status: "done" | "failed" | "pending"
	verdict: (Stamp & { verdict: CheckVerdict }) | null
}

export interface DeflationView extends CheckView<DeflationResult> {
	applied: Stamp | null
	/** Lapse recordings the job still has to watch before it drafts. */
	recordingsLeft: number
}

/** Claude's drafts for one approval, or null for a build, which has none. */
export interface T2Checks {
	deflation: DeflationView
	features: CheckView<FeaturesResult>
	reviewId: string
}
