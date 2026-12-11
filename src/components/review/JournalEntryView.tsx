"use client"

import type { ReactNode } from "react"
import { EntryBody, EntryLapses, EntryTime } from "@/components/review/EntryParts"
import { Paper, StatusTag } from "@/components/review/ui"
import type { ReviewEntry } from "@/lib/review-platform/types"

const entryDate = (iso: string): string =>
	new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
		year: "numeric",
	})

/**
 * One journal entry, as Fabricate's review screen shows it: the body, its images, its timelapses and – when a reviewer may act – the deflation controls underneath.
 *
 * Lapse recordings play in Fabricate's own player, open by default as on Fabricate's review screen; a recording uploaded to Half Life's own bucket is a plain video.
 */
export function JournalEntryView({ entry, reviewer }: { entry: ReviewEntry; reviewer?: ReactNode }) {
	const title = entry.title.trim()
	const date = entryDate(entry.date)
	return (
		<Paper
			actions={<EntryTime entry={entry} />}
			meta={
				<>
					{title ? date : null}
					{entry.countsHours ? null : (
						<>
							{title ? " · " : null}
							<StatusTag label="Hackatime-tracked" status="tracked" />
						</>
					)}
				</>
			}
			title={title || date}
		>
			<EntryBody entry={entry} />
			{entry.timelapseUrls.length > 0 ? (
				<div className="entry__lapses">
					<EntryLapses urls={entry.timelapseUrls} />
				</div>
			) : null}
			{reviewer}
		</Paper>
	)
}
