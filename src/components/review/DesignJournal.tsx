import Link from "next/link"
import { JournalEntryView } from "@/components/review/JournalEntryView"
import { shipHref } from "@/components/review/shipRoutes"
import { StatusTag } from "@/components/review/ui"
import { fmtHours } from "@/lib/numbers"
import type { ReviewDesignJournal } from "@/lib/review-platform/types"

/** Fabricate's "Design ship" section: a build's design journal under its own entries, read-only and outside every total. */
export function DesignJournal({ design, queueQuery }: { design: ReviewDesignJournal; queueQuery: string }) {
	const { approvedAt, approvedHours, entries, submissionId } = design
	if (entries.length === 0) return null
	return (
		<>
			<h3 className="page-head__eyebrow">
				{submissionId ? <Link href={shipHref(submissionId, queueQuery)}>Design ship</Link> : "Design ship"} (
				{entries.length} {entries.length === 1 ? "entry" : "entries"}
				{approvedAt
					? `, ${approvedHours === null ? "" : `${fmtHours(approvedHours)} `}approved ${approvedAt}`
					: ", not approved yet"}
				) · not part of this ship
			</h3>
			<div className="timeline">
				{entries.map(entry => (
					<JournalEntryView
						entry={entry}
						key={entry.id}
						reviewer={
							<p>
								<StatusTag label="Design ship" status="design" />
							</p>
						}
					/>
				))}
			</div>
		</>
	)
}
