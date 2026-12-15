"use client"

import Link from "next/link"
import { IconBook } from "@/components/platform/icons"
import { Button, Panel } from "@/components/platform/ui"
import { getStarterProject } from "@/lib/config/onboarding"
import { useStore } from "@/lib/store"

/**
 * What to do next, at the top of the trail: the current checkpoint named, with its guidance, its lock reason, and the doors out of it.
 *
 * The pucks already say all of this in hover tips – which touch devices and first-time makers never find – and the trail auto-scrolls to the current node, so a maker landing mid-week met a puck with no words around it. This card says the same things in the open, and its button does the scrolling the tips never could.
 */
export function CurrentActionCard() {
	const {
		allCheckpoints,
		currentCheckpointId,
		deadlineOf,
		lockReason,
		phaseStatusOf,
		projects,
		stateOf,
		weekOf,
		weekPassed,
	} = useStore()
	if (!currentCheckpointId) return null
	const checkpoint = allCheckpoints.find(c => c.id === currentCheckpointId)
	if (!checkpoint) return null

	const week = weekOf(checkpoint.weekId)
	const status = phaseStatusOf(week.id)
	const { done } = stateOf(checkpoint.id)
	const lock = lockReason(checkpoint.id)
	const deadline = deadlineOf(week)
	const statusLine =
		status === "in_review"
			? "Handed in – waiting for review. Click the Submit checkpoint to unsubmit it."
			: status === "update_requested"
				? "Returned for changes – fix it and resubmit from the Submit checkpoint."
				: null
	// A build week inherits its design week's project, exactly as the starter banner's matching does.
	const designWeekId = week.phase === "build" ? week.id - 5 : week.id
	const project = projects.find(p => p.weekId === designWeekId)
	const starter = project?.starterProjectId ? getStarterProject(project.starterProjectId) : undefined

	return (
		<div className="mb-2 pt-6">
			<Panel className="bg-paper px-5 py-4 sm:px-6" radius={20} tone="line">
				<p className="label text-violet-deep">
					Now · Week {week.id} {week.phase === "design" ? "design" : "build"}
				</p>
				<h2 className="mt-1 text-[1.15rem] leading-tight font-extrabold text-navy">{checkpoint.title}</h2>
				{checkpoint.blurb && (
					<p className="mt-1 max-w-[62ch] text-[0.9rem] leading-snug text-navy-soft">{checkpoint.blurb}</p>
				)}
				{statusLine && <p className="hand mt-2 text-[0.88rem] font-semibold text-navy">{statusLine}</p>}
				{lock && <p className="hand mt-1 text-[0.84rem] text-navy-soft">{lock}</p>}
				{!done && deadline && !weekPassed(week.id) && (
					<p className="hand mt-1 text-[0.84rem] text-navy-soft">Closes {deadline}</p>
				)}
				<div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
					<Button
						onClick={() =>
							document
								.querySelector<HTMLElement>(`[data-cp="${checkpoint.id}"]`)
								?.scrollIntoView({ behavior: "smooth", block: "center" })
						}
						size="sm"
						variant="solid"
					>
						Go to checkpoint
					</Button>
					{starter && (
						<a
							className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
							href={starter.guideUrl}
							rel="noopener noreferrer"
							target="_blank"
						>
							<IconBook className="text-[1rem]" /> Read the starter guide
						</a>
					)}
					<Link
						className="text-[0.85rem] font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
						href={week.phase === "build" ? "/docs/submitting-builds" : "/docs/submitting"}
					>
						How submitting works
					</Link>
				</div>
			</Panel>
		</div>
	)
}
