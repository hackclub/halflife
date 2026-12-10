import "server-only"
import { projectDisplayTitle } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewPass, ReviewResult } from "@/lib/enums"
import db from "@/lib/prisma8"
import type { ReviewOption, UnifiedFilters, UnifiedList, UnifiedRow } from "@/lib/review-platform/types"
import { openNoteKinds } from "@/lib/review-platform/unified-notes"
import { unifiedQueue } from "@/lib/review-platform/unified-queue"
import { shortStamp } from "@/lib/review-platform/unified-shared"
import { DAY_MS, parseDbTimestamp } from "@/lib/time"

/** How many sent approvals the dashboard's sent tab lists, newest first. */
const SENT_LIMIT = 300

/** Website approvals that reached the unified database. */
const sentScope = () =>
	db.orm.public.SubmissionReview.where({
		invalidated: false,
		pass: ReviewPass.FINAL,
		result: ReviewResult.APPROVED,
	})
		.where(review => review.reviewerId.isNotNull())
		.where(review => review.unifiedApprovedAt.isNotNull())

/** Each option once, with how many rows carry it, most first. */
function optionsOf(values: readonly { label: string; value: string }[], chosen: string): ReviewOption[] {
	const counts = new Map<string, ReviewOption>()
	for (const { label, value } of values) {
		const option = counts.get(value)
		if (option) option.count++
		else counts.set(value, { count: 1, label, value })
	}
	if (chosen && !counts.has(chosen)) counts.set(chosen, { count: 0, label: "(none on this tab)", value: chosen })
	return [...counts.values()].toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** The T2 dashboard: the approvals waiting for this admin in queue order, or the latest sent, narrowed by the filters. */
export async function listUnified(viewerId: string, filters: UnifiedFilters): Promise<UnifiedList> {
	const [waitingIds, sentCount] = await Promise.all([
		unifiedQueue(viewerId),
		sentScope().aggregate(a => ({ count: a.count() })),
	])
	const ids =
		filters.status === "waiting"
			? waitingIds
			: (
					await sentScope()
						.orderBy(review => review.unifiedApprovedAt.desc())
						.select("id")
						.limit(SENT_LIMIT)
						.all()
				).map(review => review.id)
	const reviews =
		ids.length === 0
			? []
			: await db.orm.public.SubmissionReview.where(review => review.id.in(ids))
					.select(
						"createdAt",
						"frozenTier",
						"id",
						"reviewerId",
						"reviewerName",
						"tierOverride",
						"unifiedApprovedAt",
						"unifiedApprovedById",
					)
					.include("reviewer", reviewer => reviewer.select("displayName", "name"))
					.include("unifiedApprovedBy", admin => admin.select("displayName", "name"))
					.include("submission", handIn =>
						handIn
							.select("phase")
							.include("themeProject", owned => owned.include("user", user => user.select("displayName", "name"))),
					)
					.all()
	const byId = new Map(reviews.map(review => [review.id, review]))
	const noteKinds = await openNoteKinds(ids)
	const now = Date.now()
	const all = ids.flatMap(id => {
		const review = byId.get(id)
		const project = review?.submission?.themeProject
		if (!review?.submission || !project || project.deletedAt || project.userId === viewerId) return []
		const approvedAt = parseDbTimestamp(review.createdAt)
		const row: UnifiedRow = {
			ageDays: Math.max(0, Math.floor((now - approvedAt.getTime()) / DAY_MS)),
			approvedAt: shortStamp(review.createdAt),
			id: review.id,
			kind: review.submission.phase === Phase.DESIGN ? "design" : "build",
			makerName: displayName(project.user, "A maker"),
			noteKinds: noteKinds.get(review.id) ?? [],
			projectName: projectDisplayTitle(project),
			reviewerName: displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
			sentAt: review.unifiedApprovedAt ? shortStamp(review.unifiedApprovedAt) : null,
			sentBy: review.unifiedApprovedAt ? displayName(review.unifiedApprovedBy, "Ticked in Airtable") : null,
			tier: review.tierOverride ?? review.frozenTier,
		}
		return [{ reviewer: review.reviewerId ?? "", row, sender: review.unifiedApprovedById ?? "base" }]
	})

	const q = filters.q.trim().toLowerCase()
	const inTab = all.filter(
		({ row }) =>
			(!filters.kind || row.kind === filters.kind)
			&& (!q || [row.projectName, row.makerName, row.reviewerName].some(text => text.toLowerCase().includes(q))),
	)
	const shown = inTab.filter(
		item =>
			(!filters.reviewer || item.reviewer === filters.reviewer)
			&& (filters.status !== "sent" || !filters.sender || item.sender === filters.sender),
	)
	return {
		counts: { sent: sentCount.count, waiting: waitingIds.length },
		reviewers: optionsOf(
			inTab.map(item => ({ label: item.row.reviewerName, value: item.reviewer })),
			filters.reviewer,
		),
		rows: shown.map(item => item.row),
		senders:
			filters.status === "sent"
				? optionsOf(
						inTab.map(item => ({ label: item.row.sentBy ?? "", value: item.sender })),
						filters.sender,
					)
				: [],
	}
}
