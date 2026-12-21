import { Phase, PhaseStatus } from "@/lib/enums"
import { parseNullableTimestamp } from "@/lib/time"

/** A phase whose decision stands: approved at T2, or sent back. A T1 approval held for T2 still reads `in_review`. */
const CUTS_STAND: ReadonlySet<PhaseStatus> = new Set([
	PhaseStatus.approved,
	PhaseStatus.update_requested,
	PhaseStatus.rejected,
])

/** What decides whether a project's cuts show: its phase statuses and when each phase was handed in. */
export interface CutGate {
	buildStatus: PhaseStatus
	designStatus: PhaseStatus
	submissions: readonly { createdAt: Date | string; phase: Phase }[]
}

type Stamp = Date | string | null

const timeOf = (at: Stamp): number | null =>
	at instanceof Date ? at.getTime() : (parseNullableTimestamp(at)?.getTime() ?? null)

/**
 * Takes off the reviewer cuts a maker, or the public, should not see yet.
 *
 * A cut is saved on its entry (or Hackatime link) the moment the reviewer makes it, but it only applies once the phase is approved at T2 or the review that made it sent the phase back. Until then (a review under way, or a T1 approval held for T2) the row reads as if uncut. Cuts from an earlier return were made before the latest hand-in, so they stay.
 *
 * Display only: it returns copies and never touches the stored rows, so nothing read through it may be written back. Review, T2 and payouts read the stored cuts directly.
 */
export function hidePendingCuts<
	T extends { hoursApproved: number | null; phase: Phase; reviewComments?: string | null; reviewedAt: Stamp },
>(rows: readonly T[], gateFor: (row: T) => CutGate | null | undefined): T[] {
	return rows.map(row => {
		if (row.hoursApproved === null) return row
		const gate = gateFor(row)
		if (!gate) return row
		if (CUTS_STAND.has(row.phase === Phase.DESIGN ? gate.designStatus : gate.buildStatus)) return row
		const since = gate.submissions
			.filter(s => s.phase === row.phase)
			.reduce<number | null>((at, s) => Math.max(at ?? 0, timeOf(s.createdAt) ?? 0), null)
		const reviewedAt = timeOf(row.reviewedAt)
		if (reviewedAt !== null && since !== null && reviewedAt <= since) return row
		return "reviewComments" in row
			? { ...row, hoursApproved: null, reviewComments: null }
			: { ...row, hoursApproved: null }
	})
}
