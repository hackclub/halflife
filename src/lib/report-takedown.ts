import "server-only"
import type { ReportTarget } from "@/lib/enums"
import { autoHideComment, autoHidePost } from "@/lib/feed"
import type { DbOrTx } from "@/lib/prisma8"
import { isAutoTakedownTarget, shouldAutoHideReportedContent } from "@/lib/reports"

/** What one report did to the thing it named: how many people have flagged it, and whether that was enough. */
export interface AutoTakedownResult {
	hidden: boolean
	openReportCount: number
	threshold: number
}

/**
 * Remove a reel or comment from the feed once enough distinct people have reported it.
 *
 * Must run inside the transaction that created the report, with the caller holding
 * `lockKey(tx, "report:<target>:<id>")`. The lock serialises two reports arriving at once, so both
 * see the other's row and the threshold cannot be missed by a pair of reports that each saw too few.
 *
 * Only feed rows are touched. Projects, users and devlogs report into the same queue but have no
 * feed row to hide, so they keep the manual review path (see `AUTO_TAKEDOWN_TARGETS`).
 */
export async function maybeAutoHideReportedContent(
	tx: DbOrTx,
	target: ReportTarget,
	targetId: string,
	threshold: number,
): Promise<AutoTakedownResult | null> {
	if (!isAutoTakedownTarget(target)) return null

	const field = target === "REEL" ? { postId: targetId } : { commentId: targetId }
	const { count } = await tx.orm.public.ContentReport.where({ status: "OPEN", target, ...field }).aggregate(a => ({
		count: a.count(),
	}))

	if (!shouldAutoHideReportedContent(target, count, threshold))
		return { hidden: false, openReportCount: count, threshold }

	const hidden =
		target === "REEL" ? await autoHidePost(tx, targetId, count) : await autoHideComment(tx, targetId, count)
	return { hidden, openReportCount: count, threshold }
}
