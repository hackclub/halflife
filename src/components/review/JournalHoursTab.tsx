"use client"

import { useRef, useState } from "react"
import { AdjustableJournal } from "@/components/review/AdjustHours"
import { type AiDeflation, AiDeflationPanel } from "@/components/review/AiDeflation"
import { DesignJournal } from "@/components/review/DesignJournal"
import type { EntrySave } from "@/components/review/EntryReview"
import { ExperienceCheck, type ExperienceResult } from "@/components/review/ExperienceCheck"
import { formatDuration } from "@/components/review/format"
import { HackatimeReview } from "@/components/review/HackatimeReview"
import { PendingJournal } from "@/components/review/PendingJournal"
import {
	CompactEntry,
	ProjectLapses,
	ProjectTimeDecided,
	ProjectTimeReview,
	useHoursJustification,
	useProjectDeflation,
} from "@/components/review/ProjectDeflation"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper } from "@/components/review/ui"
import { useLapseKeys } from "@/components/review/useLapseKeys"
import { hoursJustificationIn } from "@/lib/review-platform/justification"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

/**
 * The review screen's "Journal & hours" tab: the journal with each entry's deflation, Hackatime, and the whole-project time when the decision used one. Shared with T2, which shows the same tab for an approval it is checking. A decision the viewer may still adjust (see `canAdjustHours`) keeps its deflation editable, the switch between per-entry and whole-project included; nothing moves until they save it.
 *
 * `experience` is the experience check shown beside the journal, or null to leave it out. `ai` is Claude's deflation draft, which only T2 passes.
 */
export function JournalHoursTab({
	ai,
	detail,
	entrySaving,
	experience,
	hidden,
	mine,
	queueQuery = "",
	viewer,
}: {
	ai?: AiDeflation
	detail: ReviewDetail
	entrySaving(id: string, state: EntrySave): void
	experience: ExperienceResult | null
	hidden: boolean
	mine: boolean
	queueQuery?: string
	viewer: ReviewViewer
}) {
	const runtime = useReviewRuntime()
	const { entries, ship } = detail
	const pending = ship.status === "pending"
	const claimedSeconds = entries.reduce((sum, e) => sum + e.secondsSpent, 0)
	const countedSeconds = entries.reduce(
		(sum, e) => sum + (e.countsHours ? (e.approvedSeconds ?? e.secondsSpent) : 0),
		0,
	)
	const lapseSeconds = entries.reduce((sum, e) => sum + e.timelapseSeconds, 0)
	const lapseLabel = lapseSeconds > 0 ? ` · ${formatDuration(lapseSeconds)} recorded` : ""
	const missingEntries = entries.filter(entry => (entry.missingImageCount ?? 0) > 0)
	const missingImages = missingEntries.reduce((sum, entry) => sum + (entry.missingImageCount ?? 0), 0)
	const projectDeflation = useProjectDeflation(detail)
	const deflationRef = useRef<HTMLDivElement>(null)
	useLapseKeys(deflationRef, !hidden)
	// The same draft the decision panel's "Hours justification" edits, so the account written here is the one it sends.
	const [hoursJustification, setHoursJustification] = useHoursJustification(detail)
	const canDeflateProject = pending && viewer.canReviewHours
	// A decided ship shows the whole-project view when its decision was one.
	const decidedProject = !pending && (ship.decision?.projectHours ?? null) !== null
	// The switch on a decided ship: which mode its adjustment is being made in, until it is saved.
	const [adjusting, setAdjusting] = useState<{ id: string; project: boolean } | null>(null)
	const adjustProject = adjusting?.id === ship.id ? adjusting.project : decidedProject
	const projectMode =
		(canDeflateProject && projectDeflation.on) || (ship.canAdjustHours ? adjustProject : decidedProject)
	// A decided ship deflated per entry still shows why its hours were cut beside the journal.
	const decidedDeflation =
		pending || decidedProject
			? ""
			: (ship.decision?.deflationReason || hoursJustificationIn(ship.decision?.justification ?? "")).trim()

	return (
		<div className="review-layout__main deflation" hidden={hidden} ref={deflationRef}>
			<div className="deflation__head">
				<h2 className="page-head__eyebrow">
					Journal ({entries.length} {entries.length === 1 ? "entry" : "entries"} · {formatDuration(claimedSeconds)}{" "}
					claimed · {formatDuration(countedSeconds)} counted{lapseLabel})
					{detail.breakdown.hackatimeHours > 0 || (detail.breakdown.hackatimeLinks ?? []).length > 0
						? ` + Hackatime ${formatDuration(Math.round(detail.breakdown.hackatimeHours * 3600))} = ${formatDuration(Math.round(detail.breakdown.computedTotal * 3600))}`
						: ""}
				</h2>
				{canDeflateProject || ship.canAdjustHours ? (
					<label className="deflation__switch">
						<input
							aria-checked={projectMode}
							checked={projectMode}
							disabled={canDeflateProject && !mine}
							onChange={e =>
								canDeflateProject
									? projectDeflation.setOn(e.target.checked)
									: setAdjusting({ id: ship.id, project: e.target.checked })
							}
							role="switch"
							type="checkbox"
						/>
						Deflate whole project
					</label>
				) : null}
			</div>
			{pending && !mine ? (
				<p className="field__hint">
					Claim this review to change what {projectMode ? "the project" : "an entry"} counts as.
				</p>
			) : null}
			{ship.hoursLocked ? <p className="field__hint">{ship.hoursLocked}</p> : null}
			{missingEntries.length > 0 ? (
				<Paper title="Missing journal images" variant="flag">
					<p>
						{missingImages === 1 ? "1 journal image is missing" : `${missingImages} journal images are missing`} across{" "}
						{missingEntries.length} {missingEntries.length === 1 ? "entry" : "entries"} because of a site-wide upload
						incident. Do not return or reject this submission for missing journal images.
					</p>
				</Paper>
			) : null}
			{/* Fabricate keeps the maker's earlier hardware beside the journal on a wide screen, to weigh the hours against. */}
			<div className={projectMode ? "deflation__grid deflation__grid--project" : "deflation__grid"}>
				{runtime.offline && !projectMode && !decidedDeflation ? null : (
					<div className="deflation__side">
						{decidedDeflation ? (
							<Paper title="Deflation justification" variant="tight">
								<p style={{ whiteSpace: "pre-wrap" }}>{decidedDeflation}</p>
							</Paper>
						) : null}
						{!pending && projectMode ? (
							<ProjectTimeDecided
								detail={detail}
								fromEntries={!decidedProject}
								key={decidedProject ? "project" : "entries"}
								lapseLabel={lapseLabel}
							/>
						) : projectMode ? (
							<fieldset className="review-lock" disabled={!mine}>
								<ProjectTimeReview
									detail={detail}
									hoursJustification={hoursJustification}
									lapseLabel={lapseLabel}
									setHoursJustification={setHoursJustification}
								/>
							</fieldset>
						) : null}
						{ai ? (
							<AiDeflationPanel
								ai={ai}
								canApply={ship.canAdjustHours}
								entries={entries}
								wholeProject={decidedProject}
							/>
						) : null}
						{runtime.offline || !experience ? null : <ExperienceCheck result={experience} />}
					</div>
				)}
				<div className="deflation__entries">
					{projectMode || ship.canAdjustHours ? null : (
						<HackatimeReview
							editable={pending && viewer.canReviewHours && !runtime.offline}
							links={detail.breakdown.hackatimeLinks ?? []}
							mine={mine}
							onSaving={entrySaving}
						/>
					)}
					{projectMode ? (
						<>
							<ProjectLapses entries={entries} />
							<div className="timeline timeline--compact">
								{entries.map(entry => (
									<CompactEntry entry={entry} key={entry.id} />
								))}
								{entries.length === 0 ? <p className="field__hint">No journal entries for this phase.</p> : null}
							</div>
						</>
					) : ship.canAdjustHours ? (
						<AdjustableJournal
							approvedHours={ship.decision?.hours ?? null}
							entries={entries}
							fromProject={decidedProject}
							handSet={ship.decision?.hoursSetByHand ?? false}
							held={ship.status === "approved" && detail.project.phaseStatus === "in_review"}
							key={decidedProject ? "project" : "entries"}
							links={detail.breakdown.hackatimeLinks ?? []}
							shipId={ship.id}
							status={ship.status}
							suggestions={ai?.check.result?.entries}
						/>
					) : (
						<PendingJournal
							editable={pending && viewer.canReviewHours}
							entries={entries}
							mine={mine}
							onSaving={entrySaving}
						/>
					)}
					{detail.design ? <DesignJournal design={detail.design} queueQuery={queueQuery} /> : null}
				</div>
			</div>
		</div>
	)
}
