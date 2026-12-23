import { Phase, PhaseStatus, ReviewResult } from "@/lib/enums"

/**
 * A project's two phase statuses.
 *
 * A structural type rather than `ThemeProject` so every caller can pass a row it selected only these two columns from, and so this module stays pure: it is imported by the review, Ari, Airtable and reel paths, and none of them should drag the rest of `lib/submissions` in for a one-line branch.
 */
export interface PhaseStatuses {
	buildStatus: PhaseStatus
	designStatus: PhaseStatus
}

/** The status of one phase, from a row carrying both. */
export function statusFor(project: PhaseStatuses, phase: Phase): PhaseStatus {
	return phase === Phase.DESIGN ? project.designStatus : project.buildStatus
}

/**
 * The update fragment that sets one phase's status.
 *
 * The inverse of `statusFor`, for `data: phaseStatusUpdate(phase, status)` – the shape that was written out at every write site.
 */
export function phaseStatusUpdate(
	phase: Phase,
	status: PhaseStatus,
): { designStatus: PhaseStatus } | { buildStatus: PhaseStatus } {
	return phase === Phase.DESIGN ? { designStatus: status } : { buildStatus: status }
}

/** The phase status a decision leaves once it applies. */
export const STATUS_FOR_RESULT: { readonly [_ in ReviewResult]: PhaseStatus } = Object.freeze({
	[ReviewResult.APPROVED]: PhaseStatus.approved,
	[ReviewResult.REJECTED]: PhaseStatus.rejected,
	[ReviewResult.RETURNED]: PhaseStatus.update_requested,
})

/**
 * The statuses a phase can be edited in: not yet handed in, or sent back for changes.
 *
 * Shared rather than repeated at each of the session and Hackatime-link writes, which each re-check it inside their transaction so a submit that commits in between refuses the write instead of landing on a frozen week.
 */
export const EDITABLE_PHASE_STATUSES: readonly PhaseStatus[] = Object.freeze([
	PhaseStatus.draft,
	PhaseStatus.update_requested,
])
