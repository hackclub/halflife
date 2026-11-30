"use client"

import { Button, Panel } from "@/components/platform/ui"
import { fmtHours } from "@/lib/projects"
import { useStore, useStoreUi } from "@/lib/store"
import { ProjectSection } from "./ProjectHeaderParts"

/**
 * The warm-up's own trail, flattened onto its page: what it has logged against what submitting asks, the next entry to write, and its one submit. The sheets these open are the season's own journal and submit sheets, run on the warm-up's week 0, so writing and handing in work the same way everywhere.
 */
export function WarmupWork({ projectId }: { projectId: string }) {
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
