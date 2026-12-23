"use client"

import { Suspense, use } from "react"
import type { AiDeflation } from "@/components/review/AiDeflation"
import { type ExperienceResult, useExperienceCheck } from "@/components/review/ExperienceCheck"
import { JournalHoursTab } from "@/components/review/JournalHoursTab"
import { SubmissionTab } from "@/components/review/SubmissionTab"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

const noSaves = (): void => undefined

/** The review screen's own Journal & hours tab, on the hand-in behind this approval: deflations show, and change until T2 sends it on (see `canAdjustHours`). */
function T2Journal({
	ai,
	experience,
	hidden,
	review,
	viewer,
}: {
	ai?: AiDeflation
	experience: ExperienceResult
	hidden: boolean
	review: Promise<ReviewDetail | null>
	viewer: ReviewViewer
}) {
	const detail = use(review)
	if (!detail) return <p className="field__hint">Couldn&rsquo;t read this hand-in&rsquo;s journal.</p>
	return (
		<JournalHoursTab
			ai={ai}
			detail={detail}
			entrySaving={noSaves}
			experience={experience}
			hidden={hidden}
			mine={false}
			viewer={viewer}
		/>
	)
}

const noErrors = (): void => undefined

/** The review screen's own Submission tab, on the hand-in behind this approval, without the claim. */
function T2Submission({
	experience,
	hidden,
	queueQuery,
	review,
	viewer,
}: {
	experience: ExperienceResult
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
			experience={experience}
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
	ai,
	opened,
	review,
	submissionId,
	tab,
	viewer,
}: {
	ai?: AiDeflation
	opened: ReadonlySet<string>
	review: Promise<ReviewDetail | null>
	submissionId: string
	tab: string
	viewer: ReviewViewer
}) {
	// The maker's earlier hardware, as the review screen shows it: asked for once, when the first tab that shows it opens.
	const experience = useExperienceCheck(submissionId, opened.has("submission") || opened.has("journal"))
	return (
		<>
			{opened.has("submission") ? (
				<div className="unified__panel unified__journal" hidden={tab !== "submission"}>
					<Suspense fallback={<p className="field__hint">Loading the submission…</p>}>
						<T2Submission
							experience={experience}
							hidden={tab !== "submission"}
							queueQuery=""
							review={review}
							viewer={viewer}
						/>
					</Suspense>
				</div>
			) : null}
			{opened.has("journal") ? (
				<div className="unified__panel unified__journal" hidden={tab !== "journal"}>
					<Suspense fallback={<p className="field__hint">Loading the journal…</p>}>
						<T2Journal ai={ai} experience={experience} hidden={tab !== "journal"} review={review} viewer={viewer} />
					</Suspense>
				</div>
			) : null}
		</>
	)
}
