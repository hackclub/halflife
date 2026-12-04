"use client"

import { useState, useSyncExternalStore } from "react"
import { replaceAddress } from "@/components/review/shipRoutes"

export type ReviewTab = "submission" | "deflation" | "files"

/** The tabs in the order they are shown. */
export const TAB_LABELS: readonly (readonly [ReviewTab, string])[] = Object.freeze([
	["submission", "Submission"],
	["files", "Files"],
	["deflation", "Journal & hours"],
])

const subscribeNothing = (): (() => void) => () => undefined

/** The tab the address's `#hash` names, if any. */
const tabFromHash = (): ReviewTab | null => TAB_LABELS.find(([id]) => `#${id}` === location.hash)?.[0] ?? null

/**
 * The open tab, and whether the file viewer has been opened yet (it stays mounted once it has, so going back to it does not re-read the repository).
 *
 * The tab is kept in the address's hash as well, so a reload lands back on it. `router.refresh()` – which every deflation autosave runs – turns into a full page load when the server answers with a different build (any deploy since the page opened) or an error, and without this that load drops the reviewer back on the submission tab mid-edit. It is the hash and not a `?tab=` because Next keys the page by its query: the first refresh after a query change re-renders the page under a new key, remounting the whole screen, which drops the reviewer's focus and scrolls them to the top.
 */
export function useReviewTab(): { filesOpened: boolean; showTab(next: ReviewTab): void; tab: ReviewTab } {
	const [picked, setPicked] = useState<ReviewTab | null>(null)
	const [filesPicked, setFilesPicked] = useState(false)
	const fromHash = useSyncExternalStore(subscribeNothing, tabFromHash, () => null)
	const tab = picked ?? fromHash ?? "submission"

	function showTab(next: ReviewTab): void {
		setPicked(next)
		if (next === "files") setFilesPicked(true)
		const url = new URL(location.href)
		url.hash = next === "submission" ? "" : next
		replaceAddress(url)
	}

	return { filesOpened: filesPicked || tab === "files", showTab, tab }
}
