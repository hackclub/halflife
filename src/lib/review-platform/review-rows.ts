import "server-only"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewResult } from "@/lib/enums"
import { round1 } from "@/lib/numbers"
import db from "@/lib/prisma8"
import type { ReviewRow, ReviewStatus, ReviewViewer } from "@/lib/review-platform/types"
import { DAY_MS, parseDbTimestamp } from "@/lib/time"

/** A submission's state in the platform's four words. */
export function statusOf(resolvedResult: ReviewResult | null): ReviewStatus {
	if (resolvedResult === ReviewResult.APPROVED) return "approved"
	if (resolvedResult === ReviewResult.RETURNED) return "returned"
	if (resolvedResult === ReviewResult.REJECTED) return "rejected"
	return "pending"
}

export const ageDays = (submittedAt: Date, until: Date): number =>
	Math.max(0, Math.floor((until.getTime() - submittedAt.getTime()) / DAY_MS))

export const shortDate = (date: Date): string =>
	date.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" })

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Who made a decision, as a name the viewer may see.
 *
 * Ari decisions carry no Half Life user and store the Ari reviewer's address as their name – often a personal one. A reviewer gets the work, not the person, so an address is shown only to the roles that see contact details, and reads as Ari for everyone else.
 */
export function deciderName(
	review: {
		reviewer: { displayName: string | null; name: string | null } | null
		reviewerId: string | null
		reviewerName: string | null
	},
	viewer: ReviewViewer,
): string {
	const named = displayName(review.reviewer)
	if (named) return named
	const stored = review.reviewerName?.trim()
	if (!stored) return review.reviewerId ? "–" : "Ari"
	if (EMAIL.test(stored)) return viewer.seesEmail ? stored : review.reviewerId ? "A reviewer" : "Ari"
	return stored
}

/** Claimed journal hours per (project, phase), for a page of rows in one grouped query. */
async function claimedHoursFor(pairs: { phase: Phase; themeProjectId: string }[]): Promise<Map<string, number>> {
	const projectIds = [...new Set(pairs.map(pair => pair.themeProjectId))]
	if (projectIds.length === 0) return new Map()
	const rows = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProjectId.in(projectIds))
		.groupBy("themeProjectId", "phase")
		.aggregate(group => ({ total: group.sum("hoursClaimed") }))
	return new Map(rows.map(row => [`${row.themeProjectId}:${row.phase}`, row.total ?? 0]))
}

/** The newest standing decision's reviewer for each resolved submission, by name. Ari decisions carry no Half Life user, so they read as Ari. */
async function deciderNames(submissionIds: string[], viewer: ReviewViewer): Promise<Map<string, string>> {
	if (submissionIds.length === 0) return new Map()
	const reviews = await db.orm.public.SubmissionReview.where({ invalidated: false })
		.where(review => review.submissionId.in(submissionIds))
		.select("submissionId", "reviewerName", "reviewerId", "createdAt")
		.include("reviewer", reviewer => reviewer.select("displayName", "image", "name", "slackId"))
		.orderBy(review => review.createdAt.asc())
		.all()
	const names = new Map<string, string>()
	for (const review of reviews) names.set(review.submissionId, deciderName(review, viewer))
	return names
}

/** The projects among these with a standing reviewer flag (see `ReviewNote`), which the queue shows as flagged. */
async function flaggedProjects(projectIds: string[]): Promise<Set<string>> {
	if (projectIds.length === 0) return new Set()
	const flags = await db.orm.public.ReviewNote.where({ clearedAt: null, flag: true })
		.where(note => note.themeProjectId.in(projectIds))
		.select("themeProjectId")
		.all()
	return new Set(flags.flatMap(flag => (flag.themeProjectId ? [flag.themeProjectId] : [])))
}

interface RowSource {
	claim: { expiresAt: string; reviewer: { displayName: string | null; id: string; name: string | null } | null } | null
	createdAt: string
	id: string
	phase: Phase
	resolvedAt: string | null
	resolvedResult: ReviewResult | null
	themeProject: {
		id: string
		requestedTier: number | null
		theme: Parameters<typeof themeLabel>[0]
		tier: number | null
		title: string
		user: { displayName: string | null; fraudFlagged: boolean; id: string; name: string | null } | null
	} | null
}

export async function toRows(
	rows: RowSource[],
	viewer: ReviewViewer,
	opts: { resubmissions?: Set<string> } = {},
): Promise<ReviewRow[]> {
	const now = new Date()
	const [hours, deciders, flagged] = await Promise.all([
		claimedHoursFor(
			rows.flatMap(row => (row.themeProject ? [{ phase: row.phase, themeProjectId: row.themeProject.id }] : [])),
		),
		deciderNames(
			rows.filter(row => row.resolvedAt).map(row => row.id),
			viewer,
		),
		flaggedProjects([...new Set(rows.flatMap(row => (row.themeProject ? [row.themeProject.id] : [])))]),
	])
	return rows.flatMap(row => {
		const project = row.themeProject
		const maker = project?.user
		if (!project || !maker) return []
		const submittedAt = parseDbTimestamp(row.createdAt)
		const status = statusOf(row.resolvedResult)
		const expiresAt = row.claim ? parseDbTimestamp(row.claim.expiresAt) : null
		const claimLive = status === "pending" && expiresAt !== null && expiresAt > now
		return [
			{
				ageDays: ageDays(submittedAt, now),
				claimExpiresAt: claimLive && expiresAt !== null ? expiresAt.toISOString() : null,
				flagged: (viewer.seesRiskFlags && maker.fraudFlagged) || flagged.has(project.id),
				hoursClaimed: round1(hours.get(`${project.id}:${row.phase}`) ?? 0),
				id: row.id,
				kind: row.phase === Phase.DESIGN ? "design" : "build",
				makerId: maker.id,
				makerName: displayName(maker, "A maker"),
				projectId: project.id,
				projectName: projectDisplayTitle(project),
				requestedTier: project.requestedTier,
				resubmission: opts.resubmissions?.has(row.id) ?? false,
				reviewerName: claimLive ? displayName(row.claim?.reviewer, "A reviewer") : (deciders.get(row.id) ?? null),
				status,
				submittedAt: shortDate(submittedAt),
				themeLabel: themeLabel(project.theme),
				tier: status === "approved" && row.phase === Phase.DESIGN ? project.tier : null,
			} satisfies ReviewRow,
		]
	})
}
