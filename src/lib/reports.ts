import type { ReportReason, ReportStatus, ReportTarget } from "@/lib/enums"

export type { ReportReason, ReportStatus, ReportTarget } from "@/lib/enums"

/**
 * What a report points at. The `id` is the row's own id: a post id for a reel, a comment id for a comment, a project id, a user id, or a work session id for a devlog.
 */
export interface ReportTargetInput {
	id: string
	type: ReportTarget
}

/** The reasons a report can give, in the order the dialog offers them. */
export const REPORT_REASONS: { id: ReportReason; label: string }[] = [
	{ id: "EXCESSIVE_AI_USE", label: "Excessive AI use" },
	{ id: "MISCONDUCT", label: "Misconduct" },
	{ id: "SPAM", label: "Spam" },
	{ id: "OTHER", label: "Other" },
]

export const REPORT_TARGET_LABELS: { [_ in ReportTarget]: string } = {
	DEVLOG: "Devlog",
	PROJECT: "Project",
	REEL: "Reel",
	REEL_COMMENT: "Reel comment",
	USER: "User",
}

export const REPORT_STATUS_LABELS: { [_ in ReportStatus]: string } = {
	DISMISSED: "Dismissed",
	OPEN: "Open",
	RESOLVED: "Resolved",
}

/**
 * The report targets that live in the feed and can be removed from it automatically.
 *
 * Projects, users and devlogs keep their current behaviour: reports put them in front of staff, but there is no feed row to hide, so nothing is taken down automatically. Adding one of these targets means giving it a hide action first.
 */
export const AUTO_TAKEDOWN_TARGETS: readonly ReportTarget[] = ["REEL", "REEL_COMMENT"]

export function isAutoTakedownTarget(target: ReportTarget): boolean {
	return AUTO_TAKEDOWN_TARGETS.includes(target)
}

/**
 * Whether the open-report count has reached the threshold that removes a target from the feed.
 *
 * `threshold` of 0 or less disables automatic takedown entirely, so a programme can turn it off from the admin panel without a deploy. The count is of distinct reporters because the database keeps at most one open report per reporter per row.
 */
export function shouldAutoHideReportedContent(
	target: ReportTarget,
	openReportCount: number,
	threshold: number,
): boolean {
	return isAutoTakedownTarget(target) && threshold > 0 && openReportCount >= threshold
}
