"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { IconBook, IconWarning } from "@/components/platform/icons"
import { RepoChecks } from "@/components/platform/modals/RepoChecks"
import { RepoSyncSettings } from "@/components/platform/RepoSyncSettings"
import { Button, Panel } from "@/components/platform/ui"
import { errorMessage } from "@/lib/api-error"
import { getStarterProject } from "@/lib/config/onboarding"
import { DESIGN_WEEKS } from "@/lib/config/printers"
import { WARMUP_WEEK_ID } from "@/lib/config/program"
import { getTier } from "@/lib/config/tiers"
import { Phase } from "@/lib/enums"
import { isPhaseDecided } from "@/lib/project-lock"
import { fmtHours } from "@/lib/projects"
import type { ProjectPageData } from "@/lib/queries/project-page"
import { useStore, useStoreUi } from "@/lib/store"
import type { Project } from "@/lib/types"
import { BomEditor } from "./BomEditor"
import { DecisionNotice } from "./DecisionNotice"
import { HackatimeLinks } from "./HackatimeLinks"
import { ProjectDetails } from "./ProjectDetails"
import { CoverImage, ProjectBackLink, ProjectFacts, ProjectSection } from "./ProjectHeaderParts"
import { ReviewState, SubmissionBudgetPanel } from "./ReviewState"
import { Timeline } from "./Timeline"

/**
 * One project, laid out the way Stasis lays out its project page: what it is at the top with its thumbnail beside it, then what the repo has, the hours tracked elsewhere, the parts list, and last the full record of the work – every entry, timelapse, reel and review, newest first.
 *
 * The store supplies the project's name, tier and weeks, as it does for every page; the server supplies the rest in `data`, because the timeline's media and the parts list are only ever wanted here.
 */

/**
 * Delete the project, behind a second click. The server decides what may go (`deleteBlockReason`); `blocked` is that answer, so a project that cannot be deleted says why instead of offering a button that would refuse.
 */
function DeleteProject({ projectId, name, blocked }: { projectId: string; name: string; blocked: string | null }) {
	const router = useRouter()
	const [confirming, setConfirming] = useState(false)
	const [deleting, setDeleting] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function remove() {
		setDeleting(true)
		setError(null)
		try {
			const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" })
			if (!res.ok) {
				const payload: unknown = await res.json().catch(() => null)
				setError(errorMessage(payload, `That did not delete (${res.status})`))
				setDeleting(false)
				return
			}
			// Left in the deleting state: the page is on its way out.
			router.push("/projects")
			router.refresh()
		} catch {
			setError("Could not reach the server. Try again.")
			setDeleting(false)
		}
	}

	return (
		<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<p className="text-[0.9rem] leading-snug text-navy-soft">
				Takes it off your trail and your projects. Its journal entries stop counting toward your hours and streak. Reels
				you posted stay in the feed.
			</p>
			{blocked ? (
				<p className="hand mt-3 text-[0.84rem] text-navy-soft">{blocked}.</p>
			) : confirming ? (
				<div className="mt-3.5 grid gap-2.5">
					<p className="text-[0.9rem] font-extrabold text-navy">Delete {name}? You can&apos;t undo this yourself.</p>
					<div className="flex flex-wrap gap-2">
						<Button disabled={deleting} onClick={() => void remove()} size="sm" variant="coral">
							{deleting ? "Deleting…" : "Yes, delete it"}
						</Button>
						<Button disabled={deleting} onClick={() => setConfirming(false)} size="sm" variant="ghost">
							Cancel
						</Button>
					</div>
				</div>
			) : (
				<Button className="mt-3.5" onClick={() => setConfirming(true)} size="sm" variant="outline">
					Delete project
				</Button>
			)}
			{error && (
				<p className="mt-2.5 text-[0.82rem] font-semibold text-coral-deep" role="alert">
					{error}
				</p>
			)}
		</Panel>
	)
}

/**
 * The warm-up's own trail, flattened onto its page: what it has logged against what submitting asks, the next entry to write, and its one submit. The sheets these open are the season's own journal and submit sheets, run on the warm-up's week 0, so writing and handing in work the same way everywhere.
 */
function WarmupWork({ projectId }: { projectId: string }) {
	const { warmupWeekOf, hoursOf, passedOf, statusOf, deadlineOf, stateOf, projects } = useStore()
	const { setOpenCheckpoint } = useStoreUi()
	const warmupWeek = warmupWeekOf(projectId)
	if (!warmupWeek) return null
	const project = projects.find(p => p.id === projectId)

	const build = warmupWeek.phase === "build"
	const hours = hoursOf(warmupWeek)
	const need = warmupWeek.submitHours
	const status = statusOf(warmupWeek)
	const handedIn = status === "in_review" || status === "approved" || status === "rejected"
	const passed = passedOf(warmupWeek)
	const deadline = deadlineOf(warmupWeek)
	const submitId = `wu-${projectId}-submit`

	const entries = warmupWeek.checkpoints.filter(c => c.kind === "journal")
	const written = entries.filter(c => stateOf(c.id).done)
	const next = entries.find(c => !stateOf(c.id).done)
	// Once the journal has closed, what there is can still be handed in, as a season week that has passed can.
	const canSubmit = !handedIn && (hours >= need || (passed && hours > 0))
	const short = Math.max(0, need - hours)
	const hasCover = Boolean(project?.coverImageKey)
	const canActuallySubmit = canSubmit && hasCover

	return (
		<ProjectSection id="warmup-title" title="Warm-up">
			<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
				<div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
					<p className="text-[0.95rem] font-extrabold text-navy tabular-nums">
						{fmtHours(hours)} logged
						<span className="font-semibold text-navy-soft">
							{" "}
							· {build ? "a finished build" : "a design"}, submit from {fmtHours(need)}
						</span>
					</p>
					{deadline && (
						<p className="hand text-[0.84rem] text-navy-soft">
							{passed ? `journal closed after ${deadline}` : `journal open until ${deadline}`}
						</p>
					)}
				</div>

				{handedIn ? (
					<p className="mt-3 text-[0.9rem] leading-relaxed text-navy-soft">
						Submitted. Where it stands with review is below.
					</p>
				) : (
					<>
						<div className="mt-4 flex flex-wrap items-center gap-2.5">
							{next && !passed && (
								<Button onClick={() => setOpenCheckpoint(next.id)} variant="gold">
									Log a session
								</Button>
							)}
							<Button
								aria-describedby={canSubmit && !hasCover ? "warmup-cover-hint" : undefined}
								disabled={!canActuallySubmit}
								onClick={() => setOpenCheckpoint(submitId)}
								variant="solid"
							>
								{build ? "Submit your build" : "Submit your design"}
							</Button>
							{!canSubmit && short > 0 && (
								<span className="hand text-[0.84rem] text-navy-soft tabular-nums">
									{fmtHours(short)} more to submit
								</span>
							)}
							{canSubmit && !hasCover && (
								<span className="hand text-[0.84rem] text-coral-deep" id="warmup-cover-hint">
									Add a cover image to your project before you can submit
								</span>
							)}
						</div>
						{passed && (
							<p className="mt-3 text-[0.86rem] leading-relaxed text-navy-soft">
								Week 1 has opened, so this warm-up takes no new entries. You can still submit what you have.
							</p>
						)}
						{written.length > 0 && !passed && (
							<p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.84rem] text-navy-soft">
								<span>Edit an entry:</span>
								{written.map(c => (
									<button
										className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
										key={c.id}
										onClick={() => setOpenCheckpoint(c.id)}
										type="button"
									>
										{c.title}
									</button>
								))}
							</p>
						)}
					</>
				)}
			</Panel>
		</ProjectSection>
	)
}

/**
 * The guide a starter project is built from. Choosing a starter happens once, on the step that names the project, and the card carrying its guide is gone the moment that step is left – but the guide is what the whole build is worked from, so the project page keeps the door to it open.
 *
 * Only a starter whose id is still in the config has one: the imported starters predate the config and carry no guide URL, so they show nothing rather than a dead link.
 */
function StarterGuide({ project }: { project: Project }) {
	const starter = project.starterProjectId ? getStarterProject(project.starterProjectId) : undefined
	if (!starter) return null

	return (
		<Panel className="mt-6 bg-gold-pale/70 px-5 py-4 sm:px-6" radius={20} tone="gold">
			<div className="flex flex-wrap items-center gap-x-6 gap-y-3">
				<div className="min-w-0 flex-1">
					<p className="label text-gold-ink">Starter project</p>
					<p className="mt-1.5 text-[0.92rem] leading-relaxed text-navy">
						You&rsquo;re building <strong className="font-extrabold">{project.name}</strong>. The guide walks you
						through every step, from the first part to the finished board.
					</p>
				</div>
				<a
					className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
					href={starter.guideUrl}
					rel="noopener noreferrer"
					target="_blank"
				>
					<IconBook className="text-[1rem]" /> Read the guide
				</a>
			</div>
		</Panel>
	)
}

export function ProjectDetail({ id, data }: { id: string; data: ProjectPageData | null }) {
	const {
		projects,
		weekOf,
		warmupWeekOf,
		weekHours,
		hoursOf,
		unsubmitPhase,
		statusOf,
		overlapUnchecked: overlapUncheckedWeek,
	} = useStore()
	const { hydrated } = useStoreUi()
	const project = projects.find(p => p.id === id)

	// A miss here is real: the id is someone else's, or the project was deleted.
	if (!project || !data) {
		const missing = hydrated || !data
		return (
			<div className="mx-auto w-full max-w-240 px-4 pt-6 sm:px-8">
				<ProjectBackLink href="/projects" label="All projects" />
				<Panel className="mt-6 bg-paper px-6 py-14 text-center" radius={20} tone="line">
					<p className="text-[1.05rem] font-extrabold text-navy">{missing ? "No such project" : "Loading…"}</p>
					{missing && (
						<p className="hand mx-auto mt-2 max-w-[40ch] text-[0.9rem] text-navy-soft">
							it may have been deleted, or it belongs to someone else.
						</p>
					)}
				</Panel>
			</div>
		)
	}

	const warmup = project.weekId === WARMUP_WEEK_ID
	// A warm-up has a week of its own, found by project: several share week 0.
	const week = (warmup ? warmupWeekOf(project.id) : null) ?? weekOf(project.weekId)
	const buildWeekId = project.weekId + DESIGN_WEEKS
	const weekFor = (phase: "DESIGN" | "BUILD") =>
		warmup ? WARMUP_WEEK_ID : phase === "DESIGN" ? project.weekId : buildWeekId

	const sessions = data.timeline.flatMap(t => (t.kind === "session" ? [t] : []))
	// Journal sessions plus everything that arrived another way (Hackatime link time, reviewer adjustments) – the same accounting the sidebar total and the project cards read, so the three never disagree. A season project spans its design week and its build week.
	const hours = warmup ? hoursOf(week) : weekHours(project.weekId) + weekHours(buildWeekId)
	const started = data.timeline.at(-1)?.at ?? 0

	// The tier is final once the design decision is approved, not the moment it is handed in: a phase returned for changes is still the maker's to revise, and the week a return reopens is exactly when they would. The build week inherits the design's tier, and a warm-up's one submit claims it the same way.
	const tierLocked = statusOf(week) === "approved"
	// The Hackatime panel opens on the build week once the design is decided, since a decided phase takes no more hours. A season project's `week` is always its design week, so the phase has to be read from the phase list.
	const designDecided = data.phases.some(p => p.phase === Phase.DESIGN && isPhaseDecided(p.status))
	const hackatimeDefaultPhase = warmup ? week.phase : designDecided ? "build" : "design"
	const grantUsd = getTier(project.tier)?.grantUsd ?? 0
	// Kept in a local so the phase survives into the unsubmit handler below.
	const { inReview } = data
	// The overlap between a recording and a Hackatime link could not be checked for a phase of this project, so the total on this page may still be counting the same sitting once through each. A season project spans its design and build weeks, five apart, so either of them is enough.
	const overlapUnchecked = overlapUncheckedWeek(project.weekId) || overlapUncheckedWeek(buildWeekId)

	return (
		<div className="mx-auto w-full max-w-240 px-4 pt-6 pb-10 sm:px-8">
			<ProjectBackLink href="/projects" label="All projects" />

			{/* ---------- what a decision asks for, first ---------- */}
			<DecisionNotice
				hasCover={Boolean(project.coverImageKey)}
				phases={data.phases}
				projectId={project.id}
				warmup={warmup}
				weekFor={weekFor}
			/>

			{/* ---------- the project itself ---------- */}
			{/* Sized by its own width, not the viewport's: the rails either side of the page take a different share at every breakpoint, and the header only has room for two columns once it is wide enough for both. Below that the thumbnail leads as a banner, and it is first in the DOM so focus order agrees with what is seen. */}
			<Panel className="@container mt-5 bg-paper px-5 py-5 sm:px-7 sm:py-6" radius={22} tone="line">
				<div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_260px] @3xl:gap-8">
					<CoverImage
						accent={week.accent}
						fallback={data.fallbackThumbnail}
						projectId={project.id}
						theme={week.theme}
						url={data.coverImageUrl}
					/>
					<div className="min-w-0 @3xl:col-start-1 @3xl:row-start-1">
						<ProjectDetails
							// A warm-up project's hours live in its imported session, not in a trail week, so its tier hint reads the timeline total.
							descriptionLocked={data.descriptionLocked}
							hours={warmup ? hours : weekHours(project.weekId)}
							locked={data.editLocked}
							// Two lines, one voice: how far it has got, then what it is. Everything else the page knows about it is further down, where it can be acted on.
							meta={
								<ProjectFacts
									buildWeekId={buildWeekId}
									entries={sessions.length}
									hours={hours}
									repo={project.githubRepo ?? null}
									startedAt={started > 0 ? started : undefined}
									starter={project.starter}
									theme={week.theme}
									tier={project.tier}
									warmup={warmup}
									weekId={project.weekId}
								/>
							}
							project={project}
							tierLocked={tierLocked}
							unsubmit={
								inReview
									? {
											label: warmup ? "this warm-up project" : `week ${weekFor(inReview)}`,
											// A warm-up project has no checkpoint of its own to address it by (several share week 0), so it names itself; a season week resolves through its checkpoint.
											run: () =>
												unsubmitPhase(
													warmup ? { phase: inReview, projectId: project.id } : `w${weekFor(inReview)}-submit`,
												),
										}
									: undefined
							}
						/>
					</div>
				</div>
			</Panel>

			{/* The guide a starter is built from */}
			<StarterGuide project={project} />

			{/* A total that may still be counting one sitting twice has to say so here, where the number is read. Only the review screen carried this, so a participant whose tracked intervals could not be read saw the doubled figure presented as fact – which is the report this answers. */}
			{overlapUnchecked && (
				<Panel className="mt-5 bg-paper px-5 py-4" radius={18} tone="line">
					<p className="flex items-start gap-2 text-[0.88rem] leading-snug text-navy">
						<IconWarning className="mt-0.5 shrink-0 text-base text-gold-ink" />
						<span>
							The hours above might count one session twice. Where you recorded with Lapse, the same time also appears
							as Hackatime heartbeats, so it is taken off one side and counted once, but Hackatime could not be read to
							check which time that was, so the overlap is still in the total. It resolves itself once Hackatime answers
							again.
						</span>
					</p>
				</Panel>
			)}

			{/* ---------- the warm-up's work, and its one hand-in ---------- */}
			{warmup && <WarmupWork projectId={project.id} />}

			{/* ---------- where review stands ---------- */}
			{data.phases.length > 0 && (
				<ProjectSection id="review-title" title="Review">
					<SubmissionBudgetPanel phases={data.phases} />
					<div className="mt-4">
						<ReviewState
							hasCover={Boolean(project.coverImageKey)}
							phases={data.phases}
							projectId={project.id}
							warmup={warmup}
							weekFor={weekFor}
						/>
					</div>
				</ProjectSection>
			)}

			{/* ---------- what the repo has ---------- */}
			<div className="mt-6">
				<RepoChecks
					editable={false}
					onResult={noop}
					project={project}
					syncRepo={
						data.repoSync.repo && data.repoSync.syncRepoDiffers ? { differs: true, repo: data.repoSync.repo } : null
					}
				/>
			</div>

			{/* ---------- keeping the repo in step ---------- */}
			<ProjectSection id="repo-sync-title" title="Sync your repo">
				<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
					<RepoSyncSettings projectId={project.id} />
				</Panel>
			</ProjectSection>

			<HackatimeLinks
				defaultPhase={hackatimeDefaultPhase}
				phases={warmup ? [week.phase] : ["design", "build"]}
				projectId={project.id}
			/>

			{/* ---------- the parts ---------- */}
			<ProjectSection id="bom-title" title="Bill of materials">
				<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
					<BomEditor
						grantUsd={grantUsd}
						items={data.bom}
						locked={data.bomLocked}
						projectId={project.id}
						taxShippingUsd={data.bomTaxShippingUsd}
						tier={project.tier}
					/>
				</Panel>
			</ProjectSection>

			{/* ---------- what happened, newest first ---------- */}
			<ProjectSection id="timeline-title" title="Timeline">
				<Panel className="bg-paper px-5 py-6 sm:px-6" radius={20} tone="line">
					{data.timeline.length === 0 ? (
						<p className="hand py-8 text-center text-[0.9rem] text-navy-soft">
							nothing on the record yet. Journal entries, timelapses and reels land here as you log them.
						</p>
					) : (
						<Timeline items={data.timeline} weekFor={weekFor} />
					)}
				</Panel>
			</ProjectSection>

			{/* ---------- last, and out of the way ---------- */}
			<ProjectSection id="delete-title" title="Delete project">
				<DeleteProject blocked={data.deleteBlocked} name={project.name} projectId={project.id} />
			</ProjectSection>
		</div>
	)
}

// Stable, so the repo checks do not re-run on every render of the page.
function noop() {}
