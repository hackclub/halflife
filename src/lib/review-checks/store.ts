import "server-only"
import type { z } from "zod"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import {
	type Approval,
	deflationDigest,
	designApproval,
	featuresDigest,
	recordingsOf,
	watchDigest,
} from "@/lib/review-checks/approval"
import {
	type CheckVerdict,
	type CheckView,
	DeflationResultSchema,
	FeaturesResultSchema,
	type ReviewCheckKind,
	type StoredApplied,
	StoredAppliedSchema,
	StoredVerdictSchema,
	type T2Checks,
} from "@/lib/review-checks/results"
import { readjustHours } from "@/lib/review-platform/readjust-hours"
import { shortStamp } from "@/lib/review-platform/unified-shared"
import type { RpcGate } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { formatDbTimestamp } from "@/lib/time"

/** The T2 page's side of Claude's drafts: showing them, marking them good or bad, asking for them again, and swapping the deflation in and back. The review-checks job writes them (see `runReviewChecks`). */

interface CheckRow {
	applied: unknown
	createdAt: string
	error: string | null
	id: string
	inputDigest: string
	kind: string
	result: unknown
	verdict: unknown
}

async function rowsFor(projectId: string): Promise<CheckRow[]> {
	const rows = await db.orm.public.ReviewCheck.where({ themeProjectId: projectId })
		.orderBy(row => row.createdAt.desc())
		.select("applied", "createdAt", "error", "id", "inputDigest", "kind", "result", "verdict")
		.all()
	return rows
}

const appliedOf = (row: CheckRow | undefined): StoredApplied | null =>
	StoredAppliedSchema.safeParse(row?.applied).data ?? null

const currentFeatures = (rows: readonly CheckRow[], approval: Approval): CheckRow | undefined =>
	rows.find(row => row.kind === "features" && row.inputDigest === featuresDigest(approval))

/** The draft made from the journal as it is, or one that is swapped in, which has the reviewer's own deflation to give back. */
function currentDeflation(rows: readonly CheckRow[], approval: Approval): CheckRow | undefined {
	const drafts = rows.filter(row => row.kind === "deflation")
	return (
		drafts.find(row => appliedOf(row) !== null) ?? drafts.find(row => row.inputDigest === deflationDigest(approval))
	)
}

async function namesOf(ids: readonly (string | undefined)[]): Promise<Map<string, string>> {
	const known = [...new Set(ids.filter(id => id !== undefined))]
	if (known.length === 0) return new Map()
	const users = await db.orm.public.User.where(user => user.id.in(known))
		.select("displayName", "id", "name")
		.all()
	return new Map(users.map(user => [user.id, displayName(user, "An admin")]))
}

function viewOf<T>(row: CheckRow | undefined, shape: z.ZodType<T>, names: ReadonlyMap<string, string>): CheckView<T> {
	const result = shape.safeParse(row?.result).data ?? null
	const verdict = StoredVerdictSchema.safeParse(row?.verdict).data
	return {
		checkedAt: row ? shortStamp(row.createdAt) : null,
		error: row?.error ?? null,
		result,
		status: result ? "done" : row ? "failed" : "pending",
		verdict: verdict
			? { at: shortStamp(verdict.at), by: names.get(verdict.byId) ?? "An admin", verdict: verdict.verdict }
			: null,
	}
}

/** Claude's drafts for an approval, for the T2 page and nowhere else: a T1 reviewer never sees them. */
export async function t2Checks(reviewId: string): Promise<T2Checks | null> {
	const approval = await designApproval(reviewId)
	if (!approval) return null
	const rows = await rowsFor(approval.projectId)
	const features = currentFeatures(rows, approval)
	const deflation = currentDeflation(rows, approval)
	const applied = appliedOf(deflation)
	const names = await namesOf([
		StoredVerdictSchema.safeParse(features?.verdict).data?.byId,
		StoredVerdictSchema.safeParse(deflation?.verdict).data?.byId,
		applied?.byId,
	])
	const watched = new Set(rows.filter(row => row.kind === "lapse_watch").map(row => row.inputDigest))
	return {
		deflation: {
			...viewOf(deflation, DeflationResultSchema, names),
			applied: applied ? { at: shortStamp(applied.at), by: names.get(applied.byId) ?? "An admin" } : null,
			recordingsLeft: recordingsOf(approval).filter(({ recording }) => !watched.has(watchDigest(recording.id))).length,
		},
		features: viewOf(features, FeaturesResultSchema, names),
		reviewId,
	}
}

/** A design approval that isn't the admin's own project, with its drafts. */
async function draftsFor(gate: RpcGate, reviewId: string): Promise<{ approval: Approval; rows: CheckRow[] }> {
	const approval = await designApproval(reviewId)
	if (!approval) throw new HttpError("NOT_FOUND", "No such design approval")
	if (approval.makerId === gate.user.id) throw new HttpError("FORBIDDEN", "You cannot check your own work")
	return { approval, rows: await rowsFor(approval.projectId) }
}

type DraftKind = Exclude<ReviewCheckKind, "lapse_watch">

/** Mark a draft good or bad, or clear the mark. */
export async function markCheck(
	gate: RpcGate,
	reviewId: string,
	kind: DraftKind,
	verdict: CheckVerdict | null,
): Promise<void> {
	const { approval, rows } = await draftsFor(gate, reviewId)
	const row = kind === "features" ? currentFeatures(rows, approval) : currentDeflation(rows, approval)
	if (!row || row.error !== null) throw new HttpError("NOT_FOUND", "There is no draft to mark")
	await db.orm.public.ReviewCheck.where({ id: row.id }).updateFirst({
		verdict: verdict ? { at: formatDbTimestamp(new Date()), byId: gate.user.id, verdict } : null,
	})
}

/** Drop a failed draft, so the job's next run does it again. A deflation's recordings that couldn't be watched go with it. */
export async function redoCheck(gate: RpcGate, reviewId: string, kind: DraftKind): Promise<void> {
	const { approval, rows } = await draftsFor(gate, reviewId)
	const row = kind === "features" ? currentFeatures(rows, approval) : currentDeflation(rows, approval)
	if (row && appliedOf(row)) throw new HttpError("CONFLICT", "Restore the reviewer's deflation before drafting again")
	const failedWatches = kind === "deflation" ? rows.filter(r => r.kind === "lapse_watch" && r.error !== null) : []
	const ids = [...(row ? [row] : []), ...failedWatches].map(r => r.id)
	if (ids.length > 0) await db.orm.public.ReviewCheck.where(check => check.id.in(ids)).deleteAndCount()
}

/**
 * Replace the reviewer's deflation with the AI draft's, entry by entry, clearing a whole-project one. What it replaced is kept on the check, so it can be put back.
 *
 * It goes through the same path as an admin re-deflating by hand, so it is refused where that is: once T2 has sent the approval on, or when an already paid design would fall below its tier's funded hours.
 */
export async function applyAiDeflation(gate: RpcGate, reviewId: string): Promise<{ approvedHours: number | null }> {
	const { approval, rows } = await draftsFor(gate, reviewId)
	const row = currentDeflation(rows, approval)
	const draft = DeflationResultSchema.safeParse(row?.result).data
	if (!row || !draft) throw new HttpError("NOT_FOUND", "There is no AI deflation to use yet")
	if (appliedOf(row)) throw new HttpError("CONFLICT", "The AI deflation is already in use")
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.select("deflationReason", "hoursOverride", "justification", "projectHours")
		.first()
	if (!review) throw new HttpError("NOT_FOUND", "No such approval")
	// Hours set by hand stand for the whole project too, so they are cleared, kept and put back as a whole-project time.
	const wholeHours = review.projectHours ?? review.hoursOverride

	const suggested = new Map(draft.entries.map(entry => [entry.id, entry]))
	const changes = approval.entries.flatMap(entry => {
		const suggestion = suggested.get(entry.id)
		if (!suggestion) return []
		const deflated = suggestion.approvedSeconds < suggestion.claimedSeconds
		const comments = deflated ? sanitize(suggestion.note) || null : null
		const hoursApproved = deflated
			? Math.min(Math.round((suggestion.approvedSeconds / 3600) * 1000) / 1000, entry.hoursClaimed)
			: entry.hoursClaimed
		const same = (entry.hoursApproved ?? entry.hoursClaimed) === hoursApproved && (entry.note || null) === comments
		return same ? [] : [{ change: { comments, hoursApproved, id: entry.id }, entry }]
	})
	if (changes.length === 0 && wholeHours === null)
		throw new HttpError("CONFLICT", "The journal already counts what the AI deflation says")

	const applied: StoredApplied = {
		at: formatDbTimestamp(new Date()),
		byId: gate.user.id,
		previous: {
			entries: changes.map(({ entry }) => ({ hours: entry.hoursApproved, id: entry.id, note: entry.note })),
			justification: review.justification,
			project: wholeHours === null ? null : { hours: wholeHours, note: review.deflationReason ?? "" },
		},
	}
	// Recorded before anything moves, and only by whoever is first, so two clicks can't keep the AI's own numbers as the ones to go back to.
	const claimed = await db.orm.public.ReviewCheck.where({ id: row.id })
		.where(check => check.applied.isNull())
		.updateAndCount({ applied: { ...applied, previous: { ...applied.previous } } })
	if (claimed !== 1) throw new HttpError("CONFLICT", "The AI deflation is already in use")
	try {
		const { approvedHours } = await readjustHours(gate, approval.submissionId, {
			canExceedClaim: false,
			entries: changes.map(({ change }) => change),
			// Null drops a whole-project time. Without one the reviewer's own hours justification is left alone.
			...(wholeHours === null ? {} : { project: null }),
		})
		return { approvedHours }
	} catch (err) {
		// A refusal changed nothing. Anything else may have failed after the hours moved, so what they were is kept.
		if (err instanceof HttpError) await db.orm.public.ReviewCheck.where({ id: row.id }).updateFirst({ applied: null })
		throw err
	}
}

/** Put back the reviewer's deflation that the AI one replaced, with the account written from it. */
export async function restoreDeflation(gate: RpcGate, reviewId: string): Promise<{ approvedHours: number | null }> {
	const { approval, rows } = await draftsFor(gate, reviewId)
	const row = currentDeflation(rows, approval)
	const applied = appliedOf(row)
	if (!row || !applied) throw new HttpError("CONFLICT", "The AI deflation isn't in use")
	const { entries, justification, project } = applied.previous
	const claimed = new Map(approval.entries.map(entry => [entry.id, entry.hoursClaimed]))
	const { approvedHours } = await readjustHours(gate, approval.submissionId, {
		// These are numbers this approval already stood at, so a figure an admin had raised goes back too.
		canExceedClaim: true,
		entries: entries.flatMap(({ hours, id, note }) => {
			const hoursApproved = hours ?? claimed.get(id)
			return hoursApproved === undefined ? [] : [{ comments: note, hoursApproved, id }]
		}),
		...(justification === null ? {} : { justification }),
		...(project ? { project } : {}),
	})
	await db.orm.public.ReviewCheck.where({ id: row.id }).updateFirst({ applied: null })
	return { approvedHours }
}
