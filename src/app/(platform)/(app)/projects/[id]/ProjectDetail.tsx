"use client"

import { IconBook, IconWarning } from "@/components/platform/icons"
import { RepoChecks } from "@/components/platform/modals/RepoChecks"
import { RepoSyncSettings } from "@/components/platform/RepoSyncSettings"
import { Panel } from "@/components/platform/ui"
import { getStarterProject, usesStarterDefaultDescription } from "@/lib/config/onboarding"
import { DESIGN_WEEKS, submitFloorFor } from "@/lib/config/printers"
import { BUILD_HOURS, MIN_PROJECT_DESCRIPTION_CHARS, WARMUP_WEEK_ID } from "@/lib/config/program"
import { ENTRY_TIER, getTier } from "@/lib/config/tiers"
import { Phase } from "@/lib/enums"
import { isPhaseDecided } from "@/lib/project-lock"
import { fmtHours } from "@/lib/projects"
import type { ProjectPageData } from "@/lib/queries/project-page"
import { SUBMISSION_LIMIT } from "@/lib/resubmissions"
import { useStore, useStoreUi } from "@/lib/store"
import type { Project } from "@/lib/types"
import { BomEditor } from "./BomEditor"
import { DecisionNotice } from "./DecisionNotice"
import { DeleteProject } from "./DeleteProject"
import { HackatimeLinks } from "./HackatimeLinks"
import { ProjectDetails } from "./ProjectDetails"
import { CoverImage, ProjectAdminLink, ProjectBackLink, ProjectFacts, ProjectSection } from "./ProjectHeaderParts"
import { ReadinessPanel, type ReadinessRow } from "./ReadinessPanel"
import { ReviewState, SubmissionBudgetPanel } from "./ReviewState"
import { Timeline } from "./Timeline"
import { WarmupWork } from "./WarmupWork"

/**
 * One project, laid out the way Stasis lays out its project page: what it is at the top with its thumbnail beside it, then what the repo has, the hours tracked elsewhere, the parts list, and last the full record of the work – every entry, timelapse, reel and review, newest first.
 *
 * The store supplies the project's name, tier and weeks, as it does for every page; the server supplies the rest in `data`, because the timeline's media and the parts list are only ever wanted here.
 */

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

export function ProjectDetail({
	id,
	data,
	canViewAdminProjects = false,
}: {
	id: string
	data: ProjectPageData | null
	/** Whether the viewer may open this project in the staff console – the page checks `VIEW_USERS`, the permission the directory itself requires. */
	canViewAdminProjects?: boolean
}) {
	const {
		projects,
		weekOf,
		designClosed,
		warmupWeekOf,
		weekHours,
		hoursOf,
		unsubmitPhase,
		statusOf,
		overlapUnchecked: overlapUncheckedWeek,
		hackatimeStale: hackatimeStaleWeek,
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
	// A link on either week that never synced or last failed to may be missing recent coding time from the total above, so the total says so here, where it is read – the stale twin of the overlap warning.
	const hackatimeStale = hackatimeStaleWeek(project.weekId) || hackatimeStaleWeek(buildWeekId)

	// Where the phase about to be handed in stands against the submit gates, from the same fields and floors the sheet reads – said here, where the fixes are, instead of discovered one refusal at a time inside the modal. The repo checks keep their own panel below and the reel is gated live in the sheet, so neither is mirrored here.
	const readinessWeek = warmup ? week : weekOf(hackatimeDefaultPhase === "build" ? buildWeekId : project.weekId)
	const readinessStatus = statusOf(readinessWeek)
	// False for a warm-up, which the design deadline does not close.
	const projectDesignClosed = designClosed(project.weekId)
	const showReadiness =
		(readinessStatus === "draft" || readinessStatus === "update_requested")
		&& !(projectDesignClosed && hackatimeDefaultPhase === "design")
	// The snapshot's tier is already the gated one (the requested tier until a decision, the decision after), so the floor reads it directly.
	const readinessTierId = project.tier
	const readinessFloor =
		hackatimeDefaultPhase === "build"
			? BUILD_HOURS
			: submitFloorFor((getTier(readinessTierId) ?? ENTRY_TIER).fundingHours)
	const readinessLogged = warmup ? hoursOf(week) : weekHours(readinessWeek.id)
	const readinessPhaseEnum = hackatimeDefaultPhase === "build" ? Phase.BUILD : Phase.DESIGN
	const readinessPhaseData = data.phases.find(p => p.phase === readinessPhaseEnum)
	const submissionsLeft = readinessPhaseData
		? readinessPhaseData.submissionLimit - readinessPhaseData.submissionsUsed
		: SUBMISSION_LIMIT
	const descriptionLength = project.description.trim().length
	const usesStarterDefault = usesStarterDefaultDescription(project.starterProjectId ?? null, project.description)
	const hasSession = sessions.some(s => s.phase === readinessPhaseEnum && s.hours > 0)
	const readinessRows: ReadinessRow[] = [
		{
			detail: usesStarterDefault
				? "Replace the starter default with your own words"
				: descriptionLength >= MIN_PROJECT_DESCRIPTION_CHARS
					? `${descriptionLength} characters`
					: `Write at least ${MIN_PROJECT_DESCRIPTION_CHARS} characters – you have ${descriptionLength}`,
			done: !usesStarterDefault && descriptionLength >= MIN_PROJECT_DESCRIPTION_CHARS,
			label: "Description",
		},
		{
			detail: project.coverImageKey ? "Added" : "Add one above",
			done: Boolean(project.coverImageKey),
			label: "Cover image",
		},
		{
			detail: `${fmtHours(readinessLogged)} of ${readinessFloor}h needed${hackatimeDefaultPhase === "build" ? "" : ` for Tier ${readinessTierId}`}`,
			done: readinessLogged >= readinessFloor,
			label: "Hours logged",
		},
		{
			detail: hasSession ? "Logged" : "Log at least one session",
			done: hasSession,
			href: "#timeline-title",
			label: "Journal session",
		},
		...(hackatimeDefaultPhase === "design"
			? [
					{
						detail:
							data.bom.length > 0 ? `${data.bom.length} parts listed` : "Add the parts you are asking funding for",
						done: data.bom.length > 0,
						href: "#bom-title",
						label: "Parts list",
					} satisfies ReadinessRow,
				]
			: []),
		{
			detail: `${submissionsLeft} of ${SUBMISSION_LIMIT}`,
			done: submissionsLeft > 0,
			href: "#review-title",
			label: "Hand-ins left",
		},
	]

	return (
		<div className="mx-auto w-full max-w-240 px-4 pt-6 pb-10 sm:px-8">
			<div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
				<ProjectBackLink href="/projects" label="All projects" />
				{canViewAdminProjects && <ProjectAdminLink projectId={project.id} />}
			</div>

			{/* ---------- what a decision asks for, first ---------- */}
			<DecisionNotice
				designClosed={projectDesignClosed}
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

			{/* A total that may still be counting one sitting twice has to say so here, where the number is read. Only the review screen carried this, so a participant whose tracked intervals could not be read saw the doubled figure presented as fact – which is the report this answers. Both ways the total can be unchecked live in one box, spaced apart, rather than stacking a panel apiece. */}
			{(overlapUnchecked || hackatimeStale) && (
				<Panel className="mt-5 bg-paper px-5 py-4" radius={18} tone="line">
					<div className="grid gap-3">
						{overlapUnchecked && (
							<p className="flex items-start gap-2 text-[0.88rem] leading-snug text-navy">
								<IconWarning className="mt-0.5 shrink-0 text-base text-gold-ink" />
								<span>
									The hours above might count one session twice. Where you recorded with Lapse, the same time also
									appears as Hackatime heartbeats, so it is taken off one side and counted once, but Hackatime could not
									be read to check which time that was, so the overlap is still in the total. It resolves itself once
									Hackatime answers again.
								</span>
							</p>
						)}
						{hackatimeStale && (
							<p className="flex items-start gap-2 text-[0.88rem] leading-snug text-navy">
								<IconWarning className="mt-0.5 shrink-0 text-base text-gold-ink" />
								<span>
									Hackatime has not synced for this week yet, so recent coding time may be missing from the total above.
									Use Sync now in the Hackatime panel below – it resolves itself once Hackatime answers again.
								</span>
							</p>
						)}
					</div>
				</Panel>
			)}

			{showReadiness && <ReadinessPanel rows={readinessRows} />}

			{/* ---------- the warm-up's work, and its one hand-in ---------- */}
			{warmup && <WarmupWork projectId={project.id} />}

			{/* ---------- where review stands ---------- */}
			{data.phases.length > 0 && (
				<ProjectSection id="review-title" title="Review">
					<SubmissionBudgetPanel phases={data.phases} />
					<div className="mt-4">
						<ReviewState
							designClosed={projectDesignClosed}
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
						<Timeline items={data.timeline} repairProjectId={id} weekFor={weekFor} />
					)}
				</Panel>
			</ProjectSection>

			{/* ---------- last, and out of the way ---------- */}
			<ProjectSection id="delete-title" title={data.rejected ? "Wipe project" : "Delete project"}>
				<DeleteProject
					blocked={data.deleteBlocked}
					name={project.name}
					projectId={project.id}
					rejected={data.rejected}
				/>
			</ProjectSection>
		</div>
	)
}

// Stable, so the repo checks do not re-run on every render of the page.
function noop() {}
