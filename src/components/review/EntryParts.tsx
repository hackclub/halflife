"use client"

import { formatDuration, isVideoUrl } from "@/components/review/format"
import { ImageGallery } from "@/components/review/ImageGallery"
import { useMediaSrc } from "@/components/review/runtime"
import { TimelapsePlayer } from "@/components/review/TimelapsePlayer"
import type { ReviewEntry } from "@/lib/review-platform/types"

/**
 * The parts of a journal entry every review surface draws the same way: its sanitised body with its images, and its timelapse recordings.
 *
 * The papers around them differ (full entry vs compact, lapses inline vs gathered into a grid), so the shell stays with each surface and only these shared pieces live here.
 */

/** An entry's body and pictures: the write-up when there is one, its images either way. */
export function EntryBody({ entry }: { entry: ReviewEntry }) {
	const missing = entry.missingImageCount ?? 0
	return (
		<>
			{missing > 0 ? (
				<div className="entry__missing-images" role="note">
					<strong>{missing === 1 ? "1 journal image is missing" : `${missing} journal images are missing`}</strong>{" "}
					because of a site-wide upload incident. Do not return or reject this submission for missing journal images.
				</div>
			) : null}
			{entry.bodyHtml ? (
				<div className="user-md" dangerouslySetInnerHTML={{ __html: entry.bodyHtml }} />
			) : (
				<p className="field__hint">No write-up.</p>
			)}
			<ImageGallery urls={entry.imageUrls} />
		</>
	)
}

/** Timelapse recordings: an uploaded video plays directly, a Lapse recording opens in Fabricate's player. */
export function EntryLapses({ urls }: { urls: readonly string[] }) {
	const mediaSrc = useMediaSrc()
	return (
		<>
			{urls.map(url =>
				isVideoUrl(url) ? (
					// biome-ignore lint/a11y/useMediaCaption: a participant upload, and there is no caption file to point a track at. An empty track is announced as an empty caption, which is worse than none.
					<video className="entry__lapse-video" controls key={url} playsInline preload="none" src={mediaSrc(url)} />
				) : (
					<TimelapsePlayer defaultOpen key={url} playable url={url} />
				),
			)}
		</>
	)
}

/** The claimed → counted time shown in an entry's corner, when a reviewer cut it enough to read differently. */
export function EntryTime({ entry }: { entry: ReviewEntry }) {
	return (
		<span className="entry__time">
			{formatDuration(entry.secondsSpent)}
			{entry.approvedSeconds !== null
			&& formatDuration(entry.approvedSeconds) !== formatDuration(entry.secondsSpent) ? (
				<span className="entry__date"> → {formatDuration(entry.approvedSeconds)} counted</span>
			) : null}
		</span>
	)
}
