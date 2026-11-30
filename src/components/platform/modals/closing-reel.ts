"use client"

import { type Dispatch, type SetStateAction, useEffect, useState } from "react"
import type { SubmissionReel } from "./SubmissionReelPicker"

export interface ClosingReel {
	clip: string | null
	clipUrl: string | null
	closingPostId: string | null
	reuseClosingReel(reel: SubmissionReel | null): void
	setClip: Dispatch<SetStateAction<string | null>>
	setClipUrl: Dispatch<SetStateAction<string | null>>
	setClosingPostId: Dispatch<SetStateAction<string | null>>
}

/**
 * The closing clip the submit sheet holds: a locally picked clip, or a reel already posted by an earlier hand-in of this week.
 */
export function useClosingReel(): ClosingReel {
	const [clip, setClip] = useState<string | null>(null)
	// The bucket URL of the closing clip, when there is one, so it can be saved and posted elsewhere afterwards.
	const [clipUrl, setClipUrl] = useState<string | null>(null)
	// A blob URL for a locally picked clip holds the whole video in memory until it is revoked – the preview is replaced or the sheet closes, not before.
	useEffect(
		() => () => {
			if (clipUrl?.startsWith("blob:")) URL.revokeObjectURL(clipUrl)
		},
		[clipUrl],
	)
	// The closing reel once it is posted. A hand-in that fails after the reel went up reuses it on the retry rather than posting the same clip twice; a new clip clears it.
	const [closingPostId, setClosingPostId] = useState<string | null>(null)

	/**
	 * Stand in a closing reel from an earlier hand-in of this same week, picked back rather than filmed again.
	 *
	 * It fills the clip slot so the sheet's own gate is satisfied, and `closingPostId` is what keeps `submit` from posting it a second time – the reel the reviewer already has is the one this hand-in closes with.
	 */
	function reuseClosingReel(reel: SubmissionReel | null): void {
		setClip(reel?.objectKey ?? null)
		setClipUrl(reel?.videoUrl ?? null)
		setClosingPostId(reel?.id ?? null)
	}

	return { clip, clipUrl, closingPostId, reuseClosingReel, setClip, setClipUrl, setClosingPostId }
}
