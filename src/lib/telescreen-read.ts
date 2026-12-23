import "server-only"
import { z } from "zod"
import db from "@/lib/prisma8"
import type { ReviewRobert, ReviewSporkVerdict, ReviewTelescreen } from "@/lib/review-platform/types"
import { robertSporkSchema, sporkVerdictSchema } from "@/lib/telescreen-schema"
import { isSporkConfigured } from "@/lib/telescreen-shared"
import { flaggedMatches, flaggedRepos } from "@/lib/telescreen-spork"
import { parseDbTimestamp } from "@/lib/time"

/** "Nov 22, 2026 17:31" (UTC), as Fabricate's cards print times. */
function stamp(value: string | null | undefined): string | null {
	if (value === null || value === undefined || value === "") return null
	const at = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? new Date(value) : parseDbTimestamp(value)
	if (Number.isNaN(at.getTime())) return null
	const date = at.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" })
	return `${date} ${at.toISOString().slice(11, 16)}`
}

/** What the review screen's Spork card, and the card for an old Robert verdict, show for this project. */
export async function telescreenForReview(themeProjectId: string): Promise<ReviewTelescreen> {
	const row = await db.orm.public.TelescreenCheck.where({ themeProjectId }).first()
	const sporkConfigured = isSporkConfigured()
	if (!row)
		return { matches: [], robert: null, robertSporkSameRepo: false, spork: null, sporkConfigured, sporkVerdict: null }

	const matches = flaggedMatches(row.sporkResult, row.robertSpork)
	const robertSpork = robertSporkSchema.safeParse(row.robertSpork)
	const fields = z.record(z.string(), z.unknown()).safeParse(row.reviewFields)
	const robert: ReviewRobert | null =
		row.robertState === "rejected_fraud" || row.trustScore !== null
			? {
					outcomeAt: stamp(row.outcomeAt),
					outcomeReason: row.outcomeReason,
					outcomeStatus: row.outcomeStatus,
					reviewedAt: stamp(row.reviewedAt),
					reviewerName: row.reviewerName,
					reviewFields: fields.success
						? Object.entries(fields.data).flatMap(([k, v]) =>
								typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? [[k, v] as const] : [],
							)
						: [],
					reviewNote: row.reviewNote,
					state: row.robertState,
					trustScore: row.trustScore,
				}
			: null

	const verdict = sporkVerdictSchema.safeParse(row.sporkVerdict)
	// A verdict stands only while it covers every flagged repo: a new match needs a fresh look.
	const sporkVerdict: ReviewSporkVerdict | null =
		verdict.success && flaggedRepos(matches).every(repo => verdict.data.repos.includes(repo))
			? { at: stamp(verdict.data.at), by: verdict.data.by, verdict: verdict.data.verdict }
			: null

	return {
		matches,
		robert,
		robertSporkSameRepo:
			robertSpork.success && robertSpork.data.status === "match" && robertSpork.data.reason === "same_repo",
		spork: row.sporkCheckedAt ? { checkedAt: stamp(row.sporkCheckedAt), error: row.sporkError } : null,
		sporkConfigured,
		sporkVerdict,
	}
}

/**
 * The projects still in review that Spork missed: never screened since the hand-in (a restart can drop the work queued after a response), or failed more than an hour ago. Oldest first.
 */
export async function findUnchecked(): Promise<string[]> {
	const open = await db.orm.public.PhaseSubmission.where({ resolvedAt: null })
		.select("createdAt", "themeProjectId")
		.orderBy(row => row.createdAt.asc())
		.all()
	const latest = new Map<string, Date>()
	for (const row of open) latest.set(row.themeProjectId, parseDbTimestamp(row.createdAt))
	if (latest.size === 0) return []

	const checks = await db.orm.public.TelescreenCheck.where(check => check.themeProjectId.in([...latest.keys()]))
		.select("sporkCheckedAt", "sporkError", "themeProjectId")
		.all()
	const byProject = new Map(checks.map(check => [check.themeProjectId, check]))
	const hourAgo = Date.now() - 60 * 60_000
	const spork: string[] = []
	for (const [themeProjectId, handedIn] of latest) {
		const check = byProject.get(themeProjectId)
		const screened = check?.sporkCheckedAt ? parseDbTimestamp(check.sporkCheckedAt).getTime() : 0
		if (screened < handedIn.getTime() || (check?.sporkError && screened < hourAgo)) spork.push(themeProjectId)
	}
	return spork
}
