"use client"

import type { PackProgress } from "@/components/review/offline/pack"
import { Paper } from "@/components/review/ui"

export function DownloadPaper({
	online,
	onCancel,
	onDownload,
	pendingIds,
	progress,
	setVideos,
	videos,
}: {
	online: boolean
	onCancel(): void
	onDownload(ids: string[]): Promise<void>
	pendingIds: string[]
	progress: PackProgress | null
	setVideos(next: boolean): void
	videos: boolean
}) {
	if (pendingIds.length === 0 && !progress) return null
	return (
		<Paper title="Download">
			{progress ? (
				<p>
					{progress.label}… <progress max={progress.total} value={progress.done} />
				</p>
			) : (
				<>
					<p>
						{pendingIds.length} {pendingIds.length === 1 ? "submission" : "submissions"} from the queue. Downloading
						takes the review screen, the repository, journal pictures and Airtable preview of each.
					</p>
					<div className="form__actions">
						<label className="field__hint">
							<input checked={videos} onChange={e => setVideos(e.target.checked)} type="checkbox" /> Include timelapse
							videos (most of the size)
						</label>
						<button
							className="btn btn--solid btn--sm"
							disabled={!online}
							onClick={() => void onDownload(pendingIds)}
							type="button"
						>
							Download
						</button>
						<button className="btn btn--ghost btn--sm" onClick={onCancel} type="button">
							Cancel
						</button>
					</div>
				</>
			)}
		</Paper>
	)
}
