import "server-only"
import {
	AirtableError,
	type AirtableRecord,
	AirtableRecordSchema,
	airtableFetch,
	getAirtableConfig,
	withRateLimitRetry,
} from "@/lib/airtable/client"
import {
	type DecisionWritten,
	describeFailure,
	markDecisionSettled,
	mirroredPhase,
	recordMirrorFailure,
	writeHeldApproval,
	writeReviewDecision,
} from "@/lib/airtable/review-decision"
import { fieldKey, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { createPendingRow, lastRecordId, withYswsWriteLock } from "@/lib/airtable/sync"
import { reviewStatusFor, reviewStatusForResult } from "@/lib/airtable/sync-labels"
import { AuditAction, logAudit } from "@/lib/audit"
import { Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/**
 * Replays review decisions whose Airtable write failed (see `mirrorReviewDecision`).
 *
 * Loops emails the maker when a row's status changes, so a replay never repeats what failed: it reads where the phase stands now and what the row says now, under the row's write lock, and writes only when the row has yet to hear of a decision that still stands. The decision is read again just before the write, so one changed in the meantime is not sent. Anything it cannot be sure of is left for a person on /admin/program.
 */

const DAY_MS = 86_400_000
/** Refusals before the job stops trying a row by itself. The job is hourly, so a day. */
const MAX_REFUSALS = 24
/** Past this a decision email would be old news, so sending it is a person's call. */
const REPLAY_WITHIN_DAYS = 7
/** How far back failures are listed. */
const LIST_WITHIN_DAYS = 60
/** Rows one run looks at, each a handful of requests. */
const MAX_PER_RUN = 25
/** Outages in a row before the run gives up until the next hour. */
const MAX_OUTAGES = 3

export interface OutstandingDecision {
	error: string
	/** When the decision itself failed to land, as opposed to a later replay of it. */
	failedAt: Date
	phase: Phase
	refusals: number
	/** The status the failed write was setting. */
	status: string
	/** The job has stopped trying this one. */
	stuck: boolean
	themeProjectId: string
}

/** Every decision whose newest mirror failed, oldest first. */
export async function findOutstandingDecisions(now = new Date()): Promise<OutstandingDecision[]> {
	const since = formatDbTimestamp(new Date(now.getTime() - LIST_WITHIN_DAYS * DAY_MS))
	const failures = (
		await db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_FAILURE })
			.where(entry => entry.createdAt.gte(since))
			.orderBy(entry => entry.createdAt.asc())
			.select("createdAt", "metadata", "targetId")
			.all()
	).filter(row => mirroredPhase(row.metadata) !== null)
	const projectIds = [...new Set(failures.flatMap(row => row.targetId ?? []))]
	if (projectIds.length === 0) return []

	const [successes, live] = await Promise.all([
		db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_SUCCESS })
			.where(entry => entry.targetId.in(projectIds))
			.orderBy(entry => entry.createdAt.asc())
			.select("createdAt", "metadata", "targetId")
			.all(),
		db.orm.public.ThemeProject.where({ deletedAt: null })
			.where(project => project.id.in(projectIds))
			.select("id")
			.all(),
	])
	const liveIds = new Set(live.map(project => project.id))
	const settledAt = new Map<string, string>()
	for (const row of successes) {
		const phase = mirroredPhase(row.metadata)
		if (phase && row.targetId) settledAt.set(`${row.targetId}:${phase}`, row.createdAt)
	}

	const outstanding = new Map<string, OutstandingDecision>()
	for (const row of failures) {
		const phase = mirroredPhase(row.metadata)
		if (!phase || !row.targetId || !liveIds.has(row.targetId) || !isRecord(row.metadata)) continue
		const key = `${row.targetId}:${phase}`
		if (row.createdAt <= (settledAt.get(key) ?? "")) continue
		const { error, replay, status, stuck } = row.metadata
		const before = replay === true ? outstanding.get(key) : undefined
		outstanding.set(key, {
			error: typeof error === "string" ? error : "unknown",
			failedAt: before?.failedAt ?? parseDbTimestamp(row.createdAt),
			phase,
			refusals: before ? before.refusals + 1 : 0,
			status: before?.status ?? (typeof status === "string" ? status : ""),
			stuck: stuck === true,
			themeProjectId: row.targetId,
		})
	}
	return [...outstanding.values()].toSorted((a, b) => a.failedAt.getTime() - b.failedAt.getTime())
}

/** Where a phase stands, as its row should say it. */
interface Standing {
	held: boolean
	note: string
	review: {
		deflationReason: string | null
		frozenApprovedHours: number | null
		justification: string | null
		reason: string | null
		reviewerEmail: string | null
	} | null
	status: string
}

async function standingDecision(themeProjectId: string, phase: Phase): Promise<Standing | null> {
	const [project, handIn] = await Promise.all([
		db.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId })
			.select("buildReviewComments", "buildStatus", "designReviewComments", "designStatus")
			.first(),
		db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.orderBy(row => row.createdAt.desc())
			.select("resolvedResult")
			.include("reviews", reviews =>
				reviews
					.where({ invalidated: false })
					.orderBy(row => row.createdAt.desc())
					.select("deflationReason", "frozenApprovedHours", "justification", "reason", "result", "reviewerEmail"),
			)
			.first(),
	])
	if (!project || !handIn) return null
	const phaseStatus = statusFor(project, phase)
	if (phaseStatus === PhaseStatus.draft) return null
	const held = phaseStatus === PhaseStatus.in_review && handIn.resolvedResult === ReviewResult.APPROVED
	const status = reviewStatusFor(phaseStatus, held)
	const [newest] = handIn.reviews
	// An admin's reopen leaves a status its review did not decide, so the row names nobody for it (see `mirrorReviewDecision`'s callers).
	const review = newest && (held || reviewStatusForResult(newest.result) === status) ? newest : null
	const comments = phase === Phase.DESIGN ? project.designReviewComments : project.buildReviewComments
	return { held, note: phaseStatus === PhaseStatus.in_review ? "" : (comments ?? "").trim(), review, status }
}

/** What became of one outstanding decision. `refused` is counted towards giving up; `unavailable` is Airtable being down; `superseded` is a decision changed while it was being sent, which stays outstanding. */
type Outcome =
	| { status: string; verdict: "replayed" | "settled" }
	| { verdict: "superseded" }
	| { detail: string; verdict: "refused" | "stuck" | "unavailable" }

const stuck = (detail: string): Outcome => ({ detail, verdict: "stuck" })

async function readRow(recordId: string): Promise<AirtableRecord | "gone"> {
	const config = getAirtableConfig()
	if (!config) throw new Error("Airtable is not configured")
	try {
		return await withRateLimitRetry("readDecisionRow", () =>
			airtableFetch(
				AirtableRecordSchema,
				config,
				`${encodeURIComponent(YSWS_SUBMISSION.tableId)}/${encodeURIComponent(recordId)}`,
			),
		)
	} catch (err) {
		if (err instanceof AirtableError && err.isRowGone) return "gone"
		throw err
	}
}

/** The row this phase's decision goes on, made as `Pending Review` when the hand-in never got one. */
async function rowFor(themeProjectId: string, phase: Phase): Promise<AirtableRecord | "gone"> {
	const known = await lastRecordId(themeProjectId, phase)
	if (known) return readRow(known)
	const recordId = await createPendingRow(themeProjectId, phase)
	if (!recordId) return "gone"
	await logAudit({
		action: AuditAction.AIRTABLE_SYNC_SUCCESS,
		metadata: { phase, recordId, retry: true },
		targetId: themeProjectId,
		targetType: "ThemeProject",
	})
	return readRow(recordId)
}

function written(result: DecisionWritten, status: string): Outcome {
	if (result.reason === "superseded") return { verdict: "superseded" }
	const failure = describeFailure(result)
	if (!failure) return { status, verdict: "replayed" }
	// The status landed and the email went with it, so another try could only send a second one.
	if (failure.partial) return stuck(failure.detail)
	return { detail: failure.detail, verdict: /^4(?!29)\d\d:/.test(failure.detail) ? "refused" : "unavailable" }
}

/** `byHand` is an admin asking for this one, which stands in for the checks that exist to avoid an unwanted email. */
async function replayUnderLock(item: OutstandingDecision, byHand: boolean, now: Date): Promise<Outcome> {
	const { phase, themeProjectId } = item
	const standing = await standingDecision(themeProjectId, phase)
	if (!standing) return { status: item.status, verdict: "settled" }
	const { note, review, status } = standing
	const stillStands = async (): Promise<boolean> =>
		JSON.stringify(await standingDecision(themeProjectId, phase)) === JSON.stringify(standing)

	// T2 writes an approval's row and refuses to finish without it, so only a later change to one can be outstanding, and the row may hold corrections made since.
	if (status === YSWS_REVIEW_STATUS.approved)
		return item.status === status && !byHand
			? stuck("This approval's hours or account changed after it was sent. Check the row in Airtable")
			: { status, verdict: "settled" }

	const row = await rowFor(themeProjectId, phase)
	if (row === "gone") return stuck("The Airtable row is gone")
	const cell = (field: { id: string; name: string }): string => {
		const value = row.fields[fieldKey(field)]
		return typeof value === "string" ? value.trim() : ""
	}
	const shown = cell(YSWS_SUBMISSION.fields.reviewStatus)

	if (standing.held) {
		if (shown === status) return { status, verdict: "settled" }
		const held = {
			approvedHours: review?.frozenApprovedHours ?? null,
			deflationReason: review?.deflationReason ?? null,
			justification: review?.justification ?? null,
			reason: review?.reason ?? null,
			reviewerEmail: review?.reviewerEmail ?? null,
		}
		return written(await writeHeldApproval(themeProjectId, phase, held, stillStands), status)
	}
	if (status === YSWS_REVIEW_STATUS.pending) {
		if (shown === status) return { status, verdict: "settled" }
		return written(
			await writeReviewDecision([themeProjectId, phase, status, null, null, null, null], stillStands),
			status,
		)
	}

	if (shown === status && cell(YSWS_SUBMISSION.fields.reviewerNotes) === note) return { status, verdict: "settled" }
	if (!byHand && shown === status)
		return stuck(`The row already says "${status}" with another note, so the maker may have been emailed already`)
	if (!byHand && now.getTime() - item.failedAt.getTime() > REPLAY_WITHIN_DAYS * DAY_MS)
		return stuck(`The decision is over ${REPLAY_WITHIN_DAYS} days old, so the maker is not emailed about it unasked`)
	return written(
		await writeReviewDecision(
			[themeProjectId, phase, status, note || null, review?.reviewerEmail ?? null, null, review?.reason ?? null],
			stillStands,
		),
		status,
	)
}

/** Replay one decision and record what came of it. */
async function replayDecision(item: OutstandingDecision, byHand: boolean, now: Date): Promise<Outcome> {
	const { phase, themeProjectId } = item
	let outcome: Outcome
	try {
		outcome = await withYswsWriteLock(themeProjectId, phase, () => replayUnderLock(item, byHand, now))
	} catch (err) {
		const refused = err instanceof AirtableError && err.status < 500 && !err.isRateLimit
		outcome = { detail: messageOf(err), verdict: refused ? "refused" : "unavailable" }
	}
	if ("status" in outcome) await markDecisionSettled(themeProjectId, phase, outcome.status)
	else if (outcome.verdict === "refused" || outcome.verdict === "stuck")
		await recordMirrorFailure(themeProjectId, phase, item.status, outcome.detail, false, {
			stuck: outcome.verdict === "stuck" || item.refusals + 1 >= MAX_REFUSALS,
		})
	return outcome
}

export interface DecisionReplaySummary {
	failed: number
	replayed: number
	settled: number
	stuck: number
}

/** The hourly sweep. Skips what it has given up on, and stops early while Airtable is down without counting that against anyone. */
export async function replayOutstandingDecisions(now = new Date()): Promise<DecisionReplaySummary> {
	const summary: DecisionReplaySummary = { failed: 0, replayed: 0, settled: 0, stuck: 0 }
	if (!getAirtableConfig() || !(await getProgramSettings()).airtableSyncEnabled) return summary
	const due = (await findOutstandingDecisions(now)).filter(item => !item.stuck).slice(0, MAX_PER_RUN)
	let outages = 0
	for (const item of due) {
		const { verdict } = await replayDecision(item, false, now)
		if (verdict === "refused" || verdict === "unavailable") summary.failed++
		else if (verdict !== "superseded") summary[verdict]++
		outages = verdict === "unavailable" ? outages + 1 : 0
		if (outages >= MAX_OUTAGES) break
	}
	return summary
}

/** An admin's retry of one decision from /admin/program. Null when it is no longer outstanding. */
export async function replayDecisionByHand(themeProjectId: string, phase: Phase): Promise<Outcome | null> {
	const item = (await findOutstandingDecisions()).find(
		candidate => candidate.themeProjectId === themeProjectId && candidate.phase === phase,
	)
	return item ? replayDecision(item, true, new Date()) : null
}
