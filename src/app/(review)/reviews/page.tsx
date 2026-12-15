import type { Metadata } from "next"
import { QueueView } from "@/components/review/QueueView"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { getQueue, isReviewStatus } from "@/lib/review-platform/queries"
import { queueFiltersFrom } from "@/lib/review-platform/queue-filters"
import { reviewViewerFor } from "@/lib/review-platform/viewer"

export const metadata: Metadata = { title: "Review queue" }

interface Props {
	searchParams: Promise<{
		cursor?: string
		flagged?: string
		kind?: string
		mine?: string
		q?: string
		round?: string
		starter?: string
		status?: string
		tier?: string
		waiting?: string
		week?: string
	}>
}

export default async function ReviewQueuePage({ searchParams }: Props) {
	const viewer = reviewViewerFor(await requirePermissionPage(Permission.REVIEW_SUBMISSIONS))
	const params = await searchParams
	const status = isReviewStatus(params.status) ? params.status : "pending"
	const mine = params.mine === "1"
	const { flagged, kind, q, round, waiting, ...facets } = queueFiltersFrom(params)
	const queue = await getQueue({
		cursor: params.cursor,
		facets,
		flagged,
		kind,
		mine,
		q,
		round,
		status,
		viewer,
		waiting,
	})
	return (
		<QueueView
			canReviewUnified={viewer.canReviewUnified}
			filters={{ ...facets, flagged, kind, mine, q, round, status, waiting }}
			queue={queue}
		/>
	)
}
