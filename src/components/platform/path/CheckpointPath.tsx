"use client"

import { useEffect, useRef } from "react"
import { PrinterPhoto } from "@/components/platform/art"
import { CurrentActionCard } from "@/components/platform/path/CurrentActionCard"
import { CurrentWeekButton } from "@/components/platform/path/CurrentWeekButton"
import { StarterGuideBanner } from "@/components/platform/path/StarterGuideBanner"
import { trailRows, WEEK_GAP } from "@/components/platform/path/trail-layout"
import { WeekBanner } from "@/components/platform/path/WeekBanner"
import { BuildDeadlineLine, DesignDeadlineLine, WeekCountdown } from "@/components/platform/path/WeekCountdown"
import { WeekTrail } from "@/components/platform/path/WeekTrail"
import { Chip, Panel } from "@/components/platform/ui"
import { printerById } from "@/lib/config/printers"
import { useStore, useStoreUi } from "@/lib/store"

function PhaseDivider() {
	return (
		<div aria-hidden="true" className="relative my-10 flex items-center gap-4">
			<span className="h-px flex-1 bg-line" />
			<Panel className="bg-mint px-5 py-2" radius={999} tone="teal">
				<p className="label text-teal-ink">Halfway! Now it&apos;s time to build</p>
			</Panel>
			<span className="h-px flex-1 bg-line" />
		</div>
	)
}

/**
 * What the whole trail is aimed at. The heading names the machine actually on the wall; the photo is always the Ender 3 V3 SE, the printer every finisher can reach, whichever goal is picked.
 *
 * No meter under it. Coins, hours and the streak are the only running totals this product keeps, and the header already carries them everywhere; a fourth bar here would be a number to check rather than a thing to want. The picture is the point.
 */
function GrandPrize() {
	const { goalId } = useStore()
	const goal = printerById(goalId)

	return (
		<Panel className="relative mt-12 overflow-hidden bg-gold-pale px-6 py-8 sm:px-10" radius={24} tone="gold">
			<div className="flex flex-col items-center gap-6 text-center sm:flex-row sm:text-left">
				<PrinterPhoto
					className="size-40 shrink-0 rounded-2xl border border-gold-deep/40 sm:size-48"
					id="ender-3-v3-se"
					sizes="(min-width: 640px) 192px, 160px"
				/>
				<div className="min-w-0">
					<Chip tone="gold">Finish all ten weeks</Chip>
					<h2 className="mt-3 text-[1.7rem] leading-tight font-extrabold tracking-[-0.03em] text-navy sm:text-[2.2rem]">
						{goal.name}
					</h2>
					<p className="mt-2 max-w-[54ch] text-[0.95rem] leading-relaxed text-navy-soft">
						Complete each week and it&apos;s yours and shipped to your door!
					</p>
				</div>
			</div>
		</Panel>
	)
}

export function CheckpointPath() {
	const { currentCheckpointId, weeks, stateOf, isPassed } = useStore()
	const { hydrated, phase } = useStoreUi()
	const scrolled = useRef(false)

	useEffect(() => {
		if (!hydrated || scrolled.current || !currentCheckpointId) return
		if (phase === "cinematic" || phase === "aim") return
		scrolled.current = true
		const node = document.querySelector<HTMLElement>(`[data-cp="${currentCheckpointId}"]`)
		if (!node) return
		node.scrollIntoView({ behavior: "auto", block: "center" })

		// The week banner is sticky, so centring the node can park its callout underneath it. Hand back whatever the banner took, plus a little air. A node on a fork row has no callout – there the node's own top is the edge that has to clear.
		const banner = node.closest("section")?.querySelector<HTMLElement>("[data-week-banner]")
		if (!banner) return
		const lead = node.querySelector<HTMLElement>("[data-callout]") ?? node
		const overlap = banner.getBoundingClientRect().bottom + 12 - lead.getBoundingClientRect().top
		if (overlap > 0) window.scrollBy(0, -overlap)
	}, [hydrated, currentCheckpointId, phase])

	// One continuous wave down the page: each week picks up where the previous trail ended, leaving a little phase room for its separating banner.
	const done = (id: string) => stateOf(id).done
	const { phases: weekPhases } = weeks.reduce<{ total: number; phases: number[] }>(
		({ total, phases }, week) => {
			phases.push(total)
			return { phases, total: total + trailRows(week, done, isPassed) + WEEK_GAP }
		},
		{ phases: [], total: 0 },
	)

	return (
		<div
			className="mx-auto w-full max-w-180 px-4 sm:px-8"
			style={{
				/* Room between a week banner and its first puck for the callout that hangs above the current checkpoint, bob included. */
				"--lead": "clamp(70px, 9vw, 80px)",
				"--node": "clamp(72px, 13.5vw, 98px)",
				/* An entry is a beat, not a milestone: smaller puck, shorter stride, so a twenty-entry week stays a trail instead of a corridor. */
				"--node-sm": "clamp(42px, 7.5vw, 54px)",
				"--step": "clamp(140px, 20vw, 162px)",
				"--step-sm": "clamp(100px, 13vw, 116px)",
			}}
		>
			<CurrentActionCard />
			{weeks.map((week, wi) => (
				<section aria-labelledby={`week-${week.id}`} data-week={week.id} key={week.id}>
					{wi === 5 && <PhaseDivider />}
					<h3 className="sr-only" id={`week-${week.id}`}>
						Week {week.id}: {week.fullName}
					</h3>
					<WeekBanner index={wi} week={week} />
					<StarterGuideBanner week={week} />
					<WeekTrail currentId={currentCheckpointId} phase={weekPhases[wi] ?? 0} week={week} />
					<WeekCountdown week={week} />
					<DesignDeadlineLine week={week} />
					<BuildDeadlineLine week={week} />
				</section>
			))}
			<CurrentWeekButton />
			<GrandPrize />
		</div>
	)
}
