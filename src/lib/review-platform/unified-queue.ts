import "server-only"
import { after } from "next/server"
import { recordIdsFromSyncEvents } from "@/lib/airtable/sync"
import { readUnifiedSubmitted } from "@/lib/airtable/ysws"
import { projectDisplayTitle } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, PhaseStatus, ReviewPass, ReviewResult } from "@/lib/enums"
import { notifyApprovalSentOn } from "@/lib/notifications"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import type { UnifiedFilters } from "@/lib/review-platform/types"
import { formatDbTimestamp } from "@/lib/time"

interface Waiting {
	createdAt: string
	/** True for an approval the console held for T2: the phase is still `in_review` and nothing has been paid yet. */
	held: boolean
	id: string
	phase: Phase
	reviewerId: string | null
	themeProjectId: string
	userId: string
}

/**
 * Website approvals still standing that have not reached the unified database, oldest first.
 *
 * A website approval is one with a Half Life reviewer: Ari's carry none. One whose phase has since left `approved` – an un-approval, or a reversal still settling – is not waiting for anything.
 */
export async function waitingApprovals(): Promise<Waiting[]> {
	const reviews = await db.orm.public.SubmissionReview.where({
		invalidated: false,
		pass: ReviewPass.FINAL,
		result: ReviewResult.APPROVED,
	})
		.where(review => review.reviewerId.isNotNull())
		.where(review => review.unifiedApprovedAt.isNull())
		.select("createdAt", "id", "reviewerId")
		.include("submission", submission =>
			submission
				.select("phase", "themeProjectId")
				.include("themeProject", project => project.select("buildStatus", "deletedAt", "designStatus", "userId")),
		)
		.orderBy(review => review.createdAt.asc())
		.all()
	const waiting: Waiting[] = []
	for (const review of reviews) {
		const project = review.submission?.themeProject
		if (!review.submission || !project || project.deletedAt) continue
		const status = statusFor(project, review.submission.phase)
		// An approval the console made waits here as `in_review` until an admin applies it (see `applyHeldApproval`). One made before the hold existed is already `approved`; both are sent from here.
		if (status !== PhaseStatus.approved && status !== PhaseStatus.in_review) continue
		waiting.push({
			createdAt: review.createdAt,
			held: status === PhaseStatus.in_review,
			id: review.id,
			phase: review.submission.phase,
			reviewerId: review.reviewerId,
			themeProjectId: review.submission.themeProjectId,
			userId: project.userId,
		})
	}
	return waiting
}

/**
 * Mark the approvals whose rows already reached the unified database – ticked by hand in the base, or before T2 existed – so they leave the queue. Fabricate's `UnifiedSubmissionSyncJob`, run when the queue is read rather than on a timer.
 *
 * `unifiedApprovedById` stays null for these: nobody approved them at T2. An unreadable base settles nothing, so a bad day leaves the queue longer rather than shorter.
 */
async function settleAlreadySent(waiting: readonly Waiting[]): Promise<Set<string>> {
	if (waiting.length === 0) return new Set()
	const projectIds = [...new Set(waiting.map(item => item.themeProjectId))]
	const events = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.where(entry => entry.targetId.in(projectIds))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const recordIds = recordIdsFromSyncEvents(events)
	const recordOf = (item: Waiting): string | undefined => recordIds.get(`${item.themeProjectId}:${item.phase}`)
	const submitted = await readUnifiedSubmitted(
		waiting.map(recordOf).filter((id): id is string => typeof id === "string"),
	)
	if (!submitted) return new Set()
	const settled = waiting.filter(item => {
		// A held approval has not been applied, so finding its row already in the base (ticked by hand, say) must not retire it: an admin still has to apply it here, and T2 is the only place that pays it.
		if (item.held) return false
		const recordId = recordOf(item)
		return recordId !== undefined && submitted.has(recordId)
	})
	if (settled.length > 0) {
		// One at a time, so only the read that stamps a row tells its maker: sent on by hand in the base is still sent on.
		const stamped: string[] = []
		for (const item of settled) {
			const count = await db.orm.public.SubmissionReview.where({ id: item.id })
				.where(review => review.unifiedApprovedAt.isNull())
				.updateAndCount({ unifiedApprovedAt: formatDbTimestamp(new Date()) })
			if (count > 0) stamped.push(item.id)
		}
		await notifyApprovalSentOn(stamped)
	}
	return new Set(settled.map(item => item.id))
}

/** What waits for this admin at T2: nobody checks their own project. */
export async function unifiedQueue(viewerId: string): Promise<string[]> {
	const waiting = await waitingApprovals()
	const sent = await settleAlreadySent(waiting)
	return waiting.filter(item => !sent.has(item.id) && item.userId !== viewerId).map(item => item.id)
}

/** When the review page last settled the queue in the background, so prefetches and quick clicks through don't each read the base. */
let lastBackgroundSettle = 0
const BACKGROUND_SETTLE_MS = 60_000

/**
 * The queue as the review page needs it, for its position and next link, read from the database alone.
 *
 * Settling against the base reads Airtable for every waiting row, which took the page seconds; it runs after the response instead, at most once a minute, and the dashboard still settles before it lists.
 */
export async function unifiedQueueFast(viewerId: string, filters: UnifiedQueueFilters): Promise<string[]> {
	const waiting = await waitingApprovals()
	if (Date.now() - lastBackgroundSettle > BACKGROUND_SETTLE_MS) {
		lastBackgroundSettle = Date.now()
		after(async () => {
			try {
				await settleAlreadySent(waiting)
			} catch (err) {
				console.error("[unified] background settle failed:", err)
			}
		})
	}
	const mine = waiting.filter(
		item =>
			item.userId !== viewerId
			&& (!filters.reviewer || item.reviewerId === filters.reviewer)
			&& (!filters.kind || (item.phase === Phase.DESIGN ? "design" : "build") === filters.kind),
	)
	const q = filters.q.trim().toLowerCase()
	if (!q || mine.length === 0) return mine.map(item => item.id)
	const named = await db.orm.public.SubmissionReview.where(review => review.id.in(mine.map(item => item.id)))
		.select("id", "reviewerName")
		.include("reviewer", reviewer => reviewer.select("displayName", "name"))
		.include("submission", handIn =>
			handIn.include("themeProject", owned => owned.include("user", user => user.select("displayName", "name"))),
		)
		.all()
	const matches = new Set(
		named
			.filter(review => {
				const project = review.submission?.themeProject
				if (!project) return false
				return [
					projectDisplayTitle(project),
					displayName(project.user, "A maker"),
					displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
				].some(text => text.toLowerCase().includes(q))
			})
			.map(review => review.id),
	)
	return mine.filter(item => matches.has(item.id)).map(item => item.id)
}

/** The dashboard's filters a review page carries, so Skip, approve and the position walk only the rows the admin narrowed to. */
export type UnifiedQueueFilters = Pick<UnifiedFilters, "kind" | "q" | "reviewer">
