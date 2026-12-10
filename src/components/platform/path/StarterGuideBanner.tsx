"use client"

import { IconBook } from "@/components/platform/icons"
import { Panel } from "@/components/platform/ui"
import { getStarterProject } from "@/lib/config/onboarding"
import { THEMES } from "@/lib/config/program"
import { Theme } from "@/lib/enums"
import { useStore } from "@/lib/store"
import type { Week } from "@/lib/types"

/**
 * The starter guide for a week whose project is a starter, on the trail itself. The project page carries the full guide card, but few people go back there mid-week – this is the same door, slimmed to one line under the week's banner. A handed-in week keeps only its record, so the banner goes away once the week is submitted.
 *
 * Only a starter whose id is still in the config has one: imported starters predate the config and carry no guide URL, so they show nothing rather than a dead link. Same rule as the project page.
 */
const SYNTH_DESIGN_WEEK = THEMES.find(t => t.id === Theme.SYNTH)?.designWeek

export function StarterGuideBanner({ week }: { week: Week }) {
	const { projects, stateOf } = useStore()
	const submitted = stateOf(`w${week.id}-submit`).done
	// A build week inherits its design week's project, exactly as the project modal's week matching does.
	const designWeekId = week.phase === "build" ? week.id - 5 : week.id
	// Synth's design week and its build week go without the banner.
	if (designWeekId === SYNTH_DESIGN_WEEK) return null
	const project = projects.find(p => p.weekId === designWeekId)
	const starter = project?.starterProjectId ? getStarterProject(project.starterProjectId) : undefined
	if (submitted || !starter || !project) return null

	return (
		<div className="mb-1 px-1">
			<Panel className="bg-gold-pale/70 px-4 py-3" radius={16} tone="gold">
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
					<p className="min-w-0 flex-1 text-[0.85rem] leading-snug text-navy">
						<span className="label text-gold-ink">Starter project · </span>
						Building <strong className="font-extrabold">{project.name}</strong>? The guide walks you through every step.
					</p>
					<a
						className="inline-flex shrink-0 items-center gap-1.5 text-[0.85rem] font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
						href={starter.guideUrl}
						rel="noopener noreferrer"
						target="_blank"
					>
						<IconBook className="text-[1rem]" /> Read the guide
					</a>
				</div>
			</Panel>
		</div>
	)
}
