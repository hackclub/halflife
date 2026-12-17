import { Paper } from "@/components/review/ui"
import type { ReviewDetail } from "@/lib/review-platform/types"

/** The warnings the console raises, as Fabricate's flagged paper. */
export function Notices({ detail }: { detail: ReviewDetail }) {
	const { breakdown, maker } = detail
	const notes: string[] = []
	if (maker.fraudFlagged) notes.push("This account is flagged. Do not approve without an admin.")
	if (maker.verificationStatus !== null && maker.verificationStatus !== "verified")
		notes.push(`Identity status is “${maker.verificationStatus}”, not verified.`)
	if (breakdown.hackatimeStale)
		notes.push(
			"Hackatime hours could not be refreshed and may be stale. Approving is refused until they resolve, unless you set an hours override.",
		)
	if (breakdown.hackatimeOverlapUnknown)
		notes.push(
			"Hackatime overlap with timelapse recordings couldn't be checked, so approving is refused until it resolves, unless you set an hours override.",
		)
	if (breakdown.hackatimePairOverlapUnknown)
		notes.push(
			"The stretch of this Hackatime project that the design phase also counts couldn't be measured apart, so approving is refused until it resolves, unless you set an hours override.",
		)
	if (!detail.ship.reviewable && detail.ship.status === "pending")
		notes.push(
			`This project's ${detail.ship.kind} phase is ${detail.project.phaseStatus.replaceAll("_", " ")}, not in review, so it can't be decided here.`,
		)
	const missingEntries = detail.entries.filter(entry => (entry.missingImageCount ?? 0) > 0)
	const missingImages = missingEntries.reduce((sum, entry) => sum + (entry.missingImageCount ?? 0), 0)
	if (missingEntries.length > 0)
		notes.push(
			`This journal has ${missingImages} missing ${missingImages === 1 ? "image" : "images"} across ${missingEntries.length} ${missingEntries.length === 1 ? "entry" : "entries"}, caused by a site-wide upload incident. Do not return or reject this submission for missing journal images.`,
		)
	if (notes.length === 0) return null
	return (
		<Paper variant="flag">
			<ul className="notes-list">
				{notes.map(note => (
					<li key={note}>{note}</li>
				))}
			</ul>
		</Paper>
	)
}
