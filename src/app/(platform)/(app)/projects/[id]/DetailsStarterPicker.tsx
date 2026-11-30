"use client"

import type { Dispatch, SetStateAction } from "react"
import { IconCheck } from "@/components/platform/icons"
import { StarterProjectCard } from "@/components/platform/StarterProjectCard"
import { Button, Chip, OptionRow } from "@/components/platform/ui"
import { getStarterProject, type StarterProject } from "@/lib/config/onboarding"
import { type PrinterGoal, submitFloorFor } from "@/lib/config/printers"
import { ENTRY_TIER } from "@/lib/config/tiers"
import { fmtHours } from "@/lib/projects"
import type { Project } from "@/lib/types"

/** The starter picker in the details form: the week's starters, each one's card, and the way back to an idea of your own. */
export function DetailsStarterPicker({
	goal,
	hotGoal,
	project,
	selectedStarter,
	setStarterId,
	setTier,
	starterId,
	starters,
	takeStarter,
	takingStarter,
}: {
	goal: PrinterGoal
	hotGoal: boolean
	project: Project
	selectedStarter: StarterProject | undefined
	setStarterId: Dispatch<SetStateAction<string | null>>
	setTier: Dispatch<SetStateAction<1 | 2 | 3>>
	starterId: string | null
	starters: readonly StarterProject[]
	takeStarter(chosen: string): void
	takingStarter: boolean
}) {
	return (
		<fieldset className="grid gap-2.5">
			<legend className="label mb-1.5 text-violet-deep">Starter project</legend>
			<p className="-mt-1 text-[0.82rem] leading-snug text-navy-soft">
				{takingStarter
					? "Starter projects are Tier 1. Switch to your own idea to choose a different tier."
					: "Building from a starter, or your own idea? Picked the wrong one by accident? Change it here."}
			</p>
			{takingStarter && hotGoal && selectedStarter?.capped === true && (
				<p className="hand text-[0.82rem] leading-snug text-coral-deep" role="status">
					Heads up: {selectedStarter.title} is meant to take about {fmtHours(submitFloorFor(ENTRY_TIER.fundingHours))}{" "}
					of work, no more. Your {goal.name} needs roughly {Math.round(goal.paceHours * 5)} coins a design week on top
					of its parts-funding to stay on pace.
				</p>
			)}
			{starters.map(s => {
				const chosen = starterId === s.id
				return (
					<StarterProjectCard
						action={
							chosen ? (
								<span className="flex flex-wrap items-center gap-x-4 gap-y-2">
									<Chip tone="teal">
										<IconCheck className="text-[0.9rem]" /> Building {s.title}
									</Chip>
									<button
										className="hand text-[0.82rem] text-violet-deep underline decoration-dashed underline-offset-4 hover:text-navy"
										onClick={() => {
											setStarterId(null)
											// Back to the tier it had: taking the starter forced tier 1, and dropping it should not bank a tier change nobody asked for.
											setTier(project.tier)
										}}
										type="button"
									>
										Use my own idea instead
									</button>
								</span>
							) : (
								<Button onClick={() => takeStarter(s.id)} size="sm" type="button" variant="outline">
									Use starter project
								</Button>
							)
						}
						chosen={chosen}
						key={s.id}
						starter={s}
					/>
				)
			})}
			{/* Your own idea is the default: picked explicitly here so a project that already has a starter can leave it even when no starters are offered anymore. */}
			{starters.length > 0 ? (
				<OptionRow
					onClick={() => {
						setStarterId(null)
						setTier(project.tier)
					}}
					selected={starterId === null}
				>
					<span className="text-[0.95rem] font-bold text-navy">My own idea</span>
				</OptionRow>
			) : (
				project.starterProjectId !== null
				&& project.starterProjectId !== undefined && (
					<OptionRow
						hint={`Leave the ${getStarterProject(project.starterProjectId)?.title ?? "starter project"} starter.`}
						onClick={() => {
							setStarterId(null)
							setTier(project.tier)
						}}
						selected={false}
					>
						<span className="text-[0.95rem] font-bold text-navy">My own idea</span>
					</OptionRow>
				)
			)}
		</fieldset>
	)
}
