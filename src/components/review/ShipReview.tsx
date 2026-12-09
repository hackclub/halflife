"use client"

import { type CSSProperties, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { AdjustableJournal } from "@/components/review/AdjustHours"
import { DecidedPanel } from "@/components/review/DecidedPanel"
import { DecisionPanel } from "@/components/review/DecisionPanel"
import type { EntrySave } from "@/components/review/EntryReview"
import { ExperienceCheck, useExperienceCheck } from "@/components/review/ExperienceCheck"
import { formatDuration } from "@/components/review/format"
import { HackatimeReview } from "@/components/review/HackatimeReview"
import { useStoredToggle, useStoredWidth } from "@/components/review/hooks"
import { PendingJournal } from "@/components/review/PendingJournal"
import {
	CompactEntry,
	ProjectLapses,
	ProjectTimeDecided,
	ProjectTimeReview,
	useHoursJustification,
	useProjectDeflation,
} from "@/components/review/ProjectDeflation"
import { ResizeHandle } from "@/components/review/ResizeHandle"
import {
	ReviewChecklist,
	type ReviewStepKey,
	reviewSteps,
	STEP_FILES,
	useReviewChecklist,
} from "@/components/review/ReviewChecklist"
import { ReviewTabs } from "@/components/review/ReviewTabs"
import { useReviewRuntime } from "@/components/review/runtime"
import { SubmissionTab } from "@/components/review/SubmissionTab"
import { nextShipHref, queueHref } from "@/components/review/shipRoutes"
import { Paper, SafeLink } from "@/components/review/ui"
import { useClaimOnArrival } from "@/components/review/useClaimOnArrival"
import { useKeepScrollAcrossReload } from "@/components/review/useKeepScrollAcrossReload"
import { useLapseKeys } from "@/components/review/useLapseKeys"
import { useReviewTab } from "@/components/review/useReviewTab"
import { hoursJustificationIn } from "@/lib/review-platform/justification"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

const FileViewer = lazy(() => import("@/components/review/FileViewer"))

/**
 * The review screen: Fabricate's `Admin/Ships/Show`, on Half Life's data.
 *
 * Kept from Fabricate: the three tabs, the review checklist, the claim and its timer, per-entry deflation, the resizable decision panel, drafts that survive a reload, and the c/s/n/d keys. Left out because Half Life has nothing they could run on: every AI check but the experience check (cart, README, follow-up, image reuse, and Claude's look at a Spork flag), the repo checklist, Slack threads, scraps and the early kit, and review telemetry. Flags and notes are kept, and take the place of the decision's internal note (see ReviewNotes). The YSWS justification composer is kept: a decision made here writes Fabricate's account to the row (see lib/review-platform/justification). Robert and Spork are kept (see lib/telescreen). Added because Half Life has them and Fabricate does not: Hackatime hours in the hours total, disputes, and the fraud and verification warnings.
 */
export function ShipReview({
	detail,
	queueQuery = "",
	viewer,
}: {
	detail: ReviewDetail
	queueQuery?: string
	viewer: ReviewViewer
}) {
	return (
		<ShipReviewInner
			detail={detail}
			key={detail.ship.id}
			links={{ back: queueHref(queueQuery), next: nextShipHref(detail.nextId, queueQuery), query: queueQuery }}
			viewer={viewer}
		/>
	)
}

function ShipReviewInner({
	detail,
	links: { back: backHref, next: nextHref, query: queueQuery },
	viewer,
}: {
	detail: ReviewDetail
	links: { back: ReturnType<typeof queueHref>; next: ReturnType<typeof nextShipHref>; query: string }
	viewer: ReviewViewer
}) {
	const runtime = useReviewRuntime()
	const { entries, project, ship } = detail
	const pending = ship.status === "pending"

	const [now, setNow] = useState(() => Date.now())
	const { filesOpened, showTab, tab } = useReviewTab()
	const [hurtGoto, setHurtGoto] = useState<{ at: number; groups: string[] } | null>(null)
	const steps = reviewSteps(detail)
	const checklist = useReviewChecklist(ship.id)
	const [stepsShown, setStepsShown] = useStoredToggle("halflife:review-checklist")
	const experience = useExperienceCheck(ship.id, !runtime.offline)
	useKeepScrollAcrossReload(ship.id)
	const [decisionOpen, setDecisionOpen] = useStoredToggle("halflife:review-decision")
	const [decisionWidth, setDecisionWidth] = useStoredWidth("halflife:review-decision-width", 416)
	const [errors, setErrors] = useState<string[]>([])
	const [acting, setActing] = useState(false)
	// "Change decision" on a decided ship: the decision form, sent as a replacement. Off again once the ship is pending, which is where a refused replacement leaves it.
	const [redeciding, setRedeciding] = useState(false)
	const replacing = redeciding && !pending && ship.canTakeBack
	const [entrySaves, setEntrySaves] = useState<{ [_: string]: EntrySave }>({})

	const claimLive = ship.claimExpiresAt !== null && Date.parse(ship.claimExpiresAt) > now
	const mine = claimLive && ship.claimedByViewer
	const takenBy = pending && claimLive && !ship.claimedByViewer ? ship.claimerName : null
	const canClaim = pending && ship.reviewable && !mine && !takenBy
	const filesView = tab === "files" && project.githubRepo !== null

	const savingEntries = Object.keys(entrySaves)
	const failedEntry = savingEntries.find(id => entrySaves[id] === "error")
	const busy = acting || savingEntries.length > 0
	const entrySaving = useCallback(
		(id: string, state: EntrySave) =>
			setEntrySaves(saves => {
				if ((saves[id] ?? null) === state) return saves
				const next = { ...saves }
				if (state) next[id] = state
				else delete next[id]
				return next
			}),
		[],
	)

	useEffect(() => {
		if (!ship.claimExpiresAt) return
		const id = setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(ship.claimExpiresAt) - Date.now()))
		return () => clearTimeout(id)
	}, [ship.claimExpiresAt])

	// The decision width on the document as well as the layout: the main column is the review's scroll box (see "Half Life" in styles/app.css) and has to stop where the decision panel starts, but it is the layout's parent, so it cannot read the layout's own value.
	useEffect(() => {
		const root = document.documentElement
		root.style.setProperty("--review-decision", `${decisionWidth}px`)
		return () => void root.style.removeProperty("--review-decision")
	}, [decisionWidth])

	// Fabricate's warm-up: the file viewer starts reading this repository shortly after the page opens, and the next ship's a little later, so the Files tab – and the next review – open on files that are already there. Best-effort: a repository GitHub will not hand over just opens cold.
	useEffect(() => {
		async function prepare(id: string, rank: number): Promise<void> {
			try {
				// biome-ignore lint/correctness/noUndeclaredDependencies: a bundler alias for the vendored file viewer (turbopack.resolveAlias in next.config.ts), not a package
				const hurt = await import("@review/hurt")
				await hurt.preprocessShip(id, rank)
			} catch {
				// Only a warm-up; the tab still loads on demand.
			}
		}
		const timers = [
			...(project.githubRepo ? [window.setTimeout(() => void prepare(ship.id, 0), 1500)] : []),
			...(detail.nextId ? [window.setTimeout(() => void prepare(detail.nextId ?? "", 1), 4000)] : []),
		]
		return () => {
			for (const timer of timers) window.clearTimeout(timer)
		}
	}, [detail.nextId, project.githubRepo, ship.id])

	// Leaving the screen while holding the claim hands it back, as Fabricate does, so the next reviewer is not locked out for the rest of the timer.
	useEffect(() => {
		if (!mine) return
		const path = `/reviews/${ship.id}`
		return () => {
			if (location.pathname === path) return
			void runtime.releaseQuietly(ship.id, true)
		}
	}, [mine, runtime, ship.id])

	const claim = useCallback(async (): Promise<boolean> => {
		setErrors([])
		try {
			await runtime.claim(ship.id)
			setNow(Date.now())
			runtime.refresh()
			return true
		} catch (err) {
			setErrors([err instanceof Error ? err.message : "Couldn't claim this review"])
			return false
		}
	}, [runtime, ship.id, setErrors])

	useClaimOnArrival({ canClaim, claim, mine, nextHref })

	const skip = useCallback(async () => {
		if (mine) await runtime.releaseQuietly(ship.id)
		runtime.push(nextHref)
	}, [mine, nextHref, runtime, ship.id])

	// A step opens where it is checked: the journal for time, otherwise the file viewer on the first pinned group (Readme, Parts list, PCB…) the repo has.
	function goToStep(step: ReviewStepKey): void {
		if (step === "time") {
			showTab("deflation")
			return
		}
		setHurtGoto(g => ({ at: (g?.at ?? 0) + 1, groups: STEP_FILES[step] }))
		showTab("files")
	}

	const toggleDecision = useCallback(() => setDecisionOpen(!decisionOpen), [decisionOpen, setDecisionOpen])

	// Fabricate's review keys. Ignored while typing, so a "c" in a message is a "c".
	useEffect(() => {
		function onKey(e: KeyboardEvent): void {
			if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
			if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']")) return
			if (e.key === "c" && canClaim) void claim()
			else if (e.key === "s" && pending) void skip()
			else if (e.key === "n" && detail.nextId) runtime.push(nextHref)
			else if (e.key === "d" && filesView) toggleDecision()
			else return
			e.preventDefault()
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [canClaim, claim, detail.nextId, filesView, nextHref, pending, runtime, skip, toggleDecision])

	const claimedSeconds = entries.reduce((sum, e) => sum + e.secondsSpent, 0)
	const countedSeconds = entries.reduce(
		(sum, e) => sum + (e.countsHours ? (e.approvedSeconds ?? e.secondsSpent) : 0),
		0,
	)
	const lapseSeconds = entries.reduce((sum, e) => sum + e.timelapseSeconds, 0)
	const lapseLabel = lapseSeconds > 0 ? ` · ${formatDuration(lapseSeconds)} recorded` : ""
	const projectDeflation = useProjectDeflation(detail)
	const deflationRef = useRef<HTMLDivElement>(null)
	useLapseKeys(deflationRef, tab === "deflation")
	// The same draft the decision panel's "Hours justification" edits, so the account written here is the one it sends.
	const [hoursJustification, setHoursJustification] = useHoursJustification(detail)
	const canDeflateProject = pending && viewer.canReviewHours
	// A decided ship shows the whole-project view when its decision was one.
	const decidedProject = !pending && (ship.decision?.projectHours ?? null) !== null
	const projectMode = (canDeflateProject && projectDeflation.on) || decidedProject
	// A decided ship deflated per entry still shows why its hours were cut beside the journal.
	const decidedDeflation =
		pending || decidedProject
			? ""
			: (ship.decision?.deflationReason || hoursJustificationIn(ship.decision?.justification ?? "")).trim()

	const tools = (
		<button aria-pressed={decisionOpen} className="review-files__tool" onClick={toggleDecision} type="button">
			{decisionOpen ? "Hide decision" : "Show decision"}
		</button>
	)

	return (
		<>
			<ReviewTabs
				back={backHref}
				canClaim={canClaim}
				checklist={
					pending && !stepsShown
						? {
								done: steps.filter(step => checklist.done.includes(step.key)).length,
								show: () => setStepsShown(true),
								total: steps.length,
							}
						: null
				}
				claim={claim}
				detail={detail}
				pending={pending}
				queueQuery={queueQuery}
				showTab={showTab}
				skip={skip}
				tab={tab}
			/>
			{pending && stepsShown ? (
				<ReviewChecklist
					done={checklist.done}
					onGo={goToStep}
					onHide={() => setStepsShown(false)}
					onToggle={step => checklist.toggle(step)}
					steps={steps}
				/>
			) : null}

			<div
				className={filesView ? "review-layout review-layout--files" : "review-layout"}
				style={{ "--review-decision": `${decisionWidth}px` } satisfies CSSProperties}
			>
				{filesOpened ? (
					<div className="review-layout__main review-files" hidden={tab !== "files"}>
						{project.githubRepo ? (
							<Suspense fallback={<p className="field__hint">Loading the file viewer…</p>}>
								<FileViewer goto={hurtGoto} repo={project.githubRepo} submissionId={ship.id} tools={tools} />
							</Suspense>
						) : (
							<Paper title="Files">
								<p>
									The file viewer reads GitHub, GitLab and Codeberg repositories, and this project&rsquo;s repository
									link isn&rsquo;t one: <SafeLink href={project.repoLink} />
								</p>
							</Paper>
						)}
					</div>
				) : null}

				<div className="review-layout__main deflation" hidden={tab !== "deflation"} ref={deflationRef}>
					<div className="deflation__head">
						<h2 className="page-head__eyebrow">
							Journal ({entries.length} {entries.length === 1 ? "entry" : "entries"} · {formatDuration(claimedSeconds)}{" "}
							claimed · {formatDuration(countedSeconds)} counted{lapseLabel})
							{detail.breakdown.hackatimeHours > 0 || (detail.breakdown.hackatimeLinks ?? []).length > 0
								? ` + Hackatime ${formatDuration(Math.round(detail.breakdown.hackatimeHours * 3600))} = ${formatDuration(Math.round(detail.breakdown.computedTotal * 3600))}`
								: ""}
						</h2>
						{canDeflateProject ? (
							<label className="deflation__switch">
								<input
									aria-checked={projectMode}
									checked={projectMode}
									disabled={!mine}
									onChange={e => projectDeflation.setOn(e.target.checked)}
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
					{/* Fabricate keeps the maker's earlier hardware beside the journal on a wide screen, to weigh the hours against. */}
					<div className={projectMode ? "deflation__grid deflation__grid--project" : "deflation__grid"}>
						{runtime.offline && !projectMode && !decidedDeflation ? null : (
							<div className="deflation__side">
								{decidedDeflation ? (
									<Paper title="Deflation justification" variant="tight">
										<p style={{ whiteSpace: "pre-wrap" }}>{decidedDeflation}</p>
									</Paper>
								) : null}
								{decidedProject ? (
									<ProjectTimeDecided detail={detail} lapseLabel={lapseLabel} />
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
								{runtime.offline ? null : <ExperienceCheck result={experience} />}
							</div>
						)}
						<div className="deflation__entries">
							{projectMode ? null : (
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
								<AdjustableJournal approvedHours={ship.decision?.hours ?? null} entries={entries} shipId={ship.id} />
							) : (
								<PendingJournal
									editable={pending && viewer.canReviewHours}
									entries={entries}
									mine={mine}
									onSaving={entrySaving}
								/>
							)}
						</div>
					</div>
				</div>

				<SubmissionTab
					detail={detail}
					experience={experience}
					hidden={tab !== "submission"}
					lapseLabel={lapseLabel}
					mine={mine}
					offline={runtime.offline}
					onErrors={setErrors}
					queueQuery={queueQuery}
					takenBy={takenBy}
					viewer={viewer}
				/>

				{!filesView || decisionOpen ? (
					<ResizeHandle
						edge="start"
						label="Resize decision panel"
						max={960}
						min={300}
						onResize={setDecisionWidth}
						width={decisionWidth}
					/>
				) : null}
				<aside className="review-layout__aside" hidden={filesView && !decisionOpen}>
					{pending || replacing ? (
						<DecisionPanel
							busy={busy}
							detail={detail}
							errors={errors}
							failedEntry={failedEntry ?? null}
							mine={mine || replacing}
							nextHref={nextHref}
							onActing={setActing}
							onCancelReplace={() => setRedeciding(false)}
							onErrors={setErrors}
							onShowEntry={id => {
								showTab("deflation")
								requestAnimationFrame(() => {
									const input = document.querySelector(`#approved-${id}`)
									input?.scrollIntoView({ block: "center" })
									if (input instanceof HTMLElement) input.focus({ preventScroll: true })
								})
							}}
							replacing={replacing}
							savingEntries={savingEntries.length}
							takenBy={takenBy}
							viewer={viewer}
						/>
					) : (
						<DecidedPanel
							detail={detail}
							errors={errors}
							onErrors={setErrors}
							onRedecide={() => setRedeciding(true)}
							viewer={viewer}
						/>
					)}
				</aside>
			</div>
		</>
	)
}
