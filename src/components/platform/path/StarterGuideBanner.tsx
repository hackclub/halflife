"use client"

import { IconBook } from "@/components/platform/icons"
import { Panel } from "@/components/platform/ui"
import { getStarterProject, starterForTheme } from "@/lib/config/onboarding"
import { useStore } from "@/lib/store"
import type { Week } from "@/lib/types"

/**
 * The starter guide for a week, on the trail itself – for the maker who took the starter, and for the beginner on a project of their own, for whom the week's starter is still the way in.
 *
 * The project page carries the full guide card, but few people go back there mid-week – this is the same door, slimmed to one line under the week's banner. A handed-in week keeps only its record, so the banner goes away once the week is submitted. Guides open on their page here (`/docs/guides/[starter]`, prerequisites and hand-in checklist first) rather than straight on GitHub; the displays set links to its own pages as ever.
 *
 * Only a starter whose id is still in the config has a guide: imported starters predate the config and carry no guide URL, so they show nothing rather than a dead link. Same rule as the project page.
 */
export function StarterGuideBanner({ week }: { week: Week }) {
	const { experience, projects, stateOf } = useStore()
	const submitted = stateOf(`w${week.id}-submit`).done
	// A build week inherits its design week's project, exactly as the project modal's week matching does.
	const designWeekId = week.phase === "build" ? week.id - 5 : week.id
	const project = projects.find(p => p.weekId === designWeekId)
	if (submitted || !project) return null

	const taken = project.starterProjectId ? getStarterProject(project.starterProjectId) : undefined
	// The snapshot's experience is the display union ("first" | "little" | …), where the onboarding helper reads the raw enum – same two answers, so the custom-project door opens for exactly who the starter fork would have.
	const isBeginner = experience === "first" || experience === "little"
	const starter = taken ?? (isBeginner ? starterForTheme(week.theme) : undefined)
	if (!starter) return null

	const isTaken = taken?.id === starter.id
	const href = starter.id === "displays" ? "/display-guides" : `/docs/guides/${starter.id}`

	return (
		<div className="mb-1 px-1">
			<Panel className="bg-gold-pale/70 px-4 py-3" radius={16} tone="gold">
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
					<p className="min-w-0 flex-1 text-[0.85rem] leading-snug text-navy">
						{isTaken ? (
							<>
								<span className="label text-gold-ink">Starter project · </span>
								Building <strong className="font-extrabold">{project.name}</strong>? The guide walks you through every
								step.
							</>
						) : (
							<>
								<span className="label text-gold-ink">Stuck? </span>
								The <strong className="font-extrabold">{starter.title}</strong> guide starts this week&rsquo;s project
								from zero.
							</>
						)}
					</p>
					<a
						className="inline-flex shrink-0 items-center gap-1.5 text-[0.85rem] font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
						href={href}
					>
						<IconBook className="text-[1rem]" /> {isTaken ? "Read the guide" : "See the guide"}
					</a>
				</div>
			</Panel>
		</div>
	)
}
