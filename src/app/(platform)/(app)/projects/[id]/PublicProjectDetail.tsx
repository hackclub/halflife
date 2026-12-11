"use client"

import Link from "next/link"
import { WeekPainting } from "@/components/platform/art"
import { IconArrowRight } from "@/components/platform/icons"
import { ProjectThumb } from "@/components/platform/ProjectThumb"
import { ReportButton } from "@/components/platform/report/ReportButton"
import { LinkButton, Panel } from "@/components/platform/ui"
import { DESIGN_WEEKS } from "@/lib/config/printers"
import { WARMUP_THEME, WARMUP_WEEK_ID } from "@/lib/config/program"
import { WEEK_META } from "@/lib/curriculum"
import { fmtHours } from "@/lib/projects"
import type { ProjectOpenDispute, PublicProjectData } from "@/lib/queries/project-page"
import { ProjectAdminLink, ProjectBackLink, ProjectFacts, ProjectSection } from "./ProjectHeaderParts"
import { Timeline } from "./Timeline"

/**
 * The default for a project with no open dispute.
 *
 * A shared list rather than a literal in the signature: an array literal there is a fresh array on every render, so anything comparing the prop by identity sees a change every time and re-renders for nothing.
 */
const NO_DISPUTES: ProjectOpenDispute[] = []

/**
 * Someone else's project: what it is, and the story of it, and nothing to edit. The owner's page reads the trail's store for its name and weeks; this one cannot – the store only holds the viewer's own projects – so everything on it comes from the server in `data`.
 *
 * A reviewer gets one addition: when a dispute is open, a way back to the console page where its thread is answered. The page cannot carry the thread itself, and a reviewer arrives here from the dispute notice to read the project before replying.
 * A staff viewer gets a second one whether or not a dispute is open: a quiet link to this project's row in the console directory, beside the back link.
 */
export function PublicProjectDetail({
	data,
	openDisputes = NO_DISPUTES,
	canViewAdminProjects = false,
}: {
	data: PublicProjectData
	openDisputes?: ProjectOpenDispute[]
	/** Whether the viewer may open this project in the staff console – the page checks `VIEW_USERS`, the permission the directory itself requires. */
	canViewAdminProjects?: boolean
}) {
	const warmup = data.weekId === WARMUP_WEEK_ID
	const week = WEEK_META.find(w => w.id === data.weekId) ?? WEEK_META[0]
	const buildWeekId = data.weekId + DESIGN_WEEKS
	const weekFor = (phase: "DESIGN" | "BUILD") =>
		warmup ? WARMUP_WEEK_ID : phase === "DESIGN" ? data.weekId : buildWeekId

	const sessions = data.timeline.flatMap(t => (t.kind === "session" ? [t] : []))

	return (
		<div className="mx-auto w-full max-w-240 px-4 pt-6 pb-10 sm:px-8">
			{/* Beside the back link, not opposite it: the status rail's goal card overlaps the content's top-right corner at xl widths. */}
			<div className="flex flex-wrap items-center gap-x-5 gap-y-2">
				<ProjectBackLink href="/explore" label="Explore" />
				{canViewAdminProjects && <ProjectAdminLink projectId={data.id} />}
			</div>

			{openDisputes.length > 0 ? (
				<Panel className="mt-5 bg-gold-pale/70 px-5 py-4 sm:px-6" radius={20} tone="gold">
					<p className="label text-gold-ink">
						Reviewers · {openDisputes.length === 1 ? "open dispute" : "open disputes"}
					</p>
					<ul className="mt-2 grid gap-3">
						{openDisputes.map(dispute => (
							<li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3" key={dispute.submissionId}>
								<p className="min-w-0 text-[0.92rem] leading-relaxed text-navy">
									The maker asked for a second look at the {dispute.phase === "DESIGN" ? "design" : "build"} decision.
									Open its review thread to answer.
								</p>
								<LinkButton href={`/admin/disputes/${dispute.submissionId}`} variant="gold">
									Open the review thread <IconArrowRight className="text-base" />
								</LinkButton>
							</li>
						))}
					</ul>
				</Panel>
			) : null}

			<Panel className="@container mt-5 bg-paper px-5 py-5 sm:px-7 sm:py-6" radius={22} tone="line">
				<div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_260px] @3xl:gap-8">
					<div
						className="relative grid aspect-[21/9] place-items-center overflow-hidden rounded-2xl @3xl:col-start-2 @3xl:aspect-[4/3]"
						style={{
							background: data.thumbnail ? "var(--color-navy)" : warmup ? "var(--color-violet-pale)" : week?.accent,
						}}
					>
						{data.thumbnail ? (
							<ProjectThumb className="absolute inset-0 size-full" thumb={data.thumbnail} />
						) : (
							<WeekPainting
								alt=""
								className="sticker-shadow aspect-square h-[82%] max-w-full"
								sizes="(min-width: 768px) 360px, 50vw"
								theme={warmup ? WARMUP_THEME.label : (week?.theme ?? "PCB")}
							/>
						)}
					</div>
					<div className="min-w-0 @3xl:col-start-1 @3xl:row-start-1">
						<p className="label text-navy-soft">
							by{" "}
							<Link
								className="text-navy-soft hover:text-navy hover:underline hover:decoration-dashed hover:underline-offset-4"
								href={`/u/${data.authorId}`}
							>
								{data.author}
							</Link>{" "}
							<span aria-hidden="true" className="text-navy-faint">
								·
							</span>{" "}
							<ReportButton
								context={data.description || data.title}
								target={{ id: data.id, type: "PROJECT" }}
								title="Report this project"
							/>
						</p>
						<h1 className="mt-1 text-[1.6rem] leading-tight font-extrabold tracking-[-0.02em] [overflow-wrap:anywhere] text-navy sm:text-[1.9rem]">
							{data.title}
						</h1>
						{data.description && (
							<p className="mt-2 max-w-[60ch] text-[0.95rem] leading-relaxed [overflow-wrap:anywhere] text-navy-soft">
								{data.description}
							</p>
						)}
						{/* The owner's page says the same two things the same way. */}
						<ProjectFacts
							buildWeekId={buildWeekId}
							entries={sessions.length}
							hours={data.hours}
							repo={data.githubRepo}
							theme={week?.theme ?? "PCB"}
							warmup={warmup}
							weekId={data.weekId}
						/>
						{/* The total above spans both weeks and is mostly claims until each is decided, so say which half is which: a reader comparing it with a review on Ari is otherwise looking at two different questions. */}
						{!warmup && data.phaseHours.length > 0 ? (
							<p className="hand mt-1.5 text-[0.8rem] text-navy-soft tabular-nums">
								{data.phaseHours
									.map(
										phase =>
											`${phase.phase} ${fmtHours(phase.hours)}${
												phase.approvedHours === null ? (phase.handsIn ? " in review" : " not handed in") : " approved"
											}`,
									)
									.join(" · ")}
							</p>
						) : null}
					</div>
				</div>
			</Panel>

			<ProjectSection
				aside={data.timeline.length > 0 && <span className="hand text-[0.84rem] text-navy-soft">newest first</span>}
				id="timeline-title"
				title="Timeline"
			>
				<Panel className="bg-paper px-5 py-6 sm:px-6" radius={20} tone="line">
					{data.timeline.length === 0 ? (
						<p className="hand py-8 text-center text-[0.9rem] text-navy-soft">nothing on the record yet.</p>
					) : (
						<Timeline allowReport items={data.timeline} weekFor={weekFor} />
					)}
				</Panel>
			</ProjectSection>
		</div>
	)
}
