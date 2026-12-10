"use client"

import { Suspense, use } from "react"
import { JournalHoursTab } from "@/components/review/JournalHoursTab"
import { SubmissionTab } from "@/components/review/SubmissionTab"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

const noSaves = (): void => undefined

/** The review screen's own Journal & hours tab, on the hand-in behind this approval: deflations show, and change until T2 sends it on (see `canAdjustHours`). */
function T2Journal({
	hidden,
	review,
	viewer,
}: {
	hidden: boolean
	review: Promise<ReviewDetail | null>
	viewer: ReviewViewer
}) {
	const detail = use(review)
	if (!detail) return <p className="field__hint">Couldn&rsquo;t read this hand-in&rsquo;s journal.</p>
	return (
		<JournalHoursTab
			detail={detail}
			entrySaving={noSaves}
			experience={null}
			hidden={hidden}
			mine={false}
			viewer={viewer}
		/>
	)
}

const noErrors = (): void => undefined

/** The review screen's own Submission tab, on the hand-in behind this approval, without the claim or the AI experience check. */
function T2Submission({
	hidden,
	queueQuery,
	review,
	viewer,
}: {
	hidden: boolean
	queueQuery: string
	review: Promise<ReviewDetail | null>
	viewer: ReviewViewer
}) {
	const detail = use(review)
	if (!detail) return <p className="field__hint">Couldn&rsquo;t read this hand-in.</p>
	return (
		<SubmissionTab
			detail={detail}
			experience={null}
			hidden={hidden}
			lapseLabel=""
			mine={false}
			offline={false}
			onErrors={noErrors}
			queueQuery={queueQuery}
			takenBy={null}
			viewer={viewer}
		/>
	)
}

/** T2's Submission and Journal & hours tabs, each mounted the first time it is opened and kept after. */
export function T2HandInTabs({
	opened,
	review,
	tab,
	viewer,
}: {
	opened: ReadonlySet<string>
	review: Promise<ReviewDetail | null>
	tab: string
	viewer: ReviewViewer
}) {
	return (
		<>
			{opened.has("submission") ? (
				<div className="unified__panel unified__journal" hidden={tab !== "submission"}>
					<Suspense fallback={<p className="field__hint">Loading the submission…</p>}>
						<T2Submission hidden={tab !== "submission"} queueQuery="" review={review} viewer={viewer} />
					</Suspense>
				</div>
			) : null}
			{opened.has("journal") ? (
				<div className="unified__panel unified__journal" hidden={tab !== "journal"}>
					<Suspense fallback={<p className="field__hint">Loading the journal…</p>}>
						<T2Journal hidden={tab !== "journal"} review={review} viewer={viewer} />
					</Suspense>
				</div>
			) : null}
		</>
	)
}
