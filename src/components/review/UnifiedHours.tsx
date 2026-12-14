import { cache } from "react"
import { formatDuration } from "@/components/review/format"
import { SafeLink } from "@/components/review/ui"
import { fmtHours } from "@/lib/numbers"
import { getReviewDetail } from "@/lib/review-platform/queries"
import type { ReviewViewer } from "@/lib/review-platform/types"

/** How T2 reads a hand-in with the review screen's own query, and what it may do on the shared Journal & hours tab. */
export const T2_VIEWER: ReviewViewer = Object.freeze({
	canOverride: false,
	// So the journal offers re-deflation, which T2 may do until it sends the approval on (see `adjustApprovedHours`).
	canReviewHours: true,
	canReviewUnified: true,
	canSetGrant: false,
	displayName: "",
	id: "",
	isAdmin: false,
	seesEmail: false,
	seesRiskFlags: false,
})

/** The hand-in as the review screen reads it, read once per request however many T2 panels ask. */
export const t2ReviewDetail = cache((submissionId: string) => getReviewDetail(submissionId, T2_VIEWER))

/**
 * The approval's time at a glance for T2: each journal entry with its Lapse recordings and any per-entry cut, the Hackatime links, and a whole-project deflation when the reviewer used one. Rendered on the server and streamed in, as reading the hours can be slow.
 */
export async function UnifiedHours({ submissionId }: { submissionId: string }) {
	const detail = await t2ReviewDetail(submissionId)
	if (!detail) return <p className="field__hint">Couldn&rsquo;t read this hand-in&rsquo;s hours.</p>
	const {
		breakdown,
		entries,
		ship: { decision },
	} = detail
	const projectHours = decision?.projectHours ?? null
	const claimed = breakdown.journalHoursClaimed + breakdown.hackatimeClaimedHours
	const approved = decision?.hours ?? breakdown.computedTotal

	return (
		<section aria-label="Hours" className="unified-hours">
			<h2 className="unified__reviewer-head">
				Hours · {fmtHours(claimed)} claimed → {fmtHours(approved)} approved
			</h2>
			{projectHours === null ? null : (
				<div className="unified-hours__deflation">
					<strong>Whole project deflated to {fmtHours(projectHours)}</strong>
					{decision?.deflationReason ? <p>{decision.deflationReason}</p> : null}
				</div>
			)}
			{entries.length > 0 ? (
				<table className="table unified-hours__table">
					<thead>
						<tr>
							<th>Date</th>
							<th>Entry</th>
							<th>Lapse</th>
							<th className="num">Time</th>
						</tr>
					</thead>
					<tbody>
						{entries.map(entry => {
							// Compared as shown, so a cut of a few seconds from rounding is not struck through.
							const cut =
								projectHours === null
								&& entry.approvedSeconds !== null
								&& formatDuration(entry.approvedSeconds) !== formatDuration(entry.secondsSpent)
							return (
								<tr key={entry.id}>
									<td className="unified-hours__date">{entry.date}</td>
									<td>
										{entry.title || "Untitled"}
										{cut && entry.reviewerNote ? <div className="unified-hours__note">{entry.reviewerNote}</div> : null}
									</td>
									<td className="unified-hours__lapse">
										{entry.timelapseUrls.length === 0 ? (
											"—"
										) : (
											<>
												<SafeLink href={entry.timelapseUrls[0]}>{formatDuration(entry.timelapseSeconds)}</SafeLink>
												{entry.timelapseUrls.length > 1 ? (
													<span className="field__hint"> ×{entry.timelapseUrls.length}</span>
												) : null}
											</>
										)}
									</td>
									<td className="num">
										{entry.countsHours ? (
											cut ? (
												<>
													<s>{formatDuration(entry.secondsSpent)}</s> {formatDuration(entry.approvedSeconds)}
												</>
											) : (
												formatDuration(entry.secondsSpent)
											)
										) : (
											<span className="field__hint">Hackatime</span>
										)}
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			) : (
				<p className="field__hint">No journal entries in this phase.</p>
			)}
			{breakdown.hackatimeLinks.length > 0 ? (
				<ul className="unified-hours__hackatime">
					{breakdown.hackatimeLinks.map(link => (
						<li key={link.id}>
							Hackatime <strong>{link.project}</strong>: {formatDuration(link.claimedSeconds)}
							{link.approvedSeconds !== null
							&& formatDuration(link.approvedSeconds) !== formatDuration(link.claimedSeconds)
								? ` → ${formatDuration(link.approvedSeconds)}`
								: ""}
						</li>
					))}
				</ul>
			) : null}
		</section>
	)
}
