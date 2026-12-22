"use client"

import { WeekPainting } from "@/components/platform/art"
import { IconChevronsUp } from "@/components/platform/icons"
import { onAccent } from "@/components/platform/ui"
import { useNow } from "@/lib/browser-state"
import { weekHandsInLine } from "@/lib/config/repo-checks"
import { formatDeadlineLocal } from "@/lib/deadline"
import { useStore } from "@/lib/store"
import type { Week } from "@/lib/types"

export function WeekBanner({ week, index }: { week: Week; index: number }) {
	const {
		deadlineOf,
		designDeadline,
		designDeadlineAt,
		designDeadlinePassed,
		designClosed,
		phaseStatusOf,
		stateOf,
		weekClosesAtMs,
		weekExtension,
		weekPassed,
		weeks,
	} = useStore()
	const nowDate = useNow()
	// The design deadline in the reader's own timezone once mounted; the programme-zone string until then.
	const designDeadlineShown =
		nowDate !== null && designDeadlineAt !== null ? formatDeadlineLocal(designDeadlineAt) : designDeadline
	const done = week.checkpoints.filter(c => stateOf(c.id).done).length
	const handsIn = weekHandsInLine(week.theme)
	const status = phaseStatusOf(week.id)
	const passed = weekPassed(week.id)
	// Where the week stands, said on the banner itself: the pucks below carry it in tooltips nobody finds on touch, and a returned week in particular has to be visible from the top of its own section.
	const statusLine =
		status === "in_review"
			? "In review – click Submit to unsubmit it"
			: status === "update_requested"
				? week.phase === "design" && designClosed(week.id)
					? "Returned – the design deadline has passed, so this is final"
					: `Returned – resubmit by ${deadlineOf(week) ?? "the week close"}`
				: status === "approved"
					? week.phase === "design"
						? `Approved – build it in week ${week.id + 5}`
						: "Approved"
					: status === "rejected"
						? "Rejected"
						: passed
							? week.phase === "design"
								? designDeadlinePassed
									? "The design deadline has passed – this week is closed"
									: `This week has passed – you can still submit what you have${designDeadlineShown ? ` until ${designDeadlineShown}` : ""}, but its journal is frozen`
								: "This week has passed – its journal is frozen"
							: null
	// The nearest earlier week of this phase that passed with nothing handed in, named on the first open week of the phase – the one place a maker choosing what to do next will read it.
	const owedWeek = weeks.findLast(
		w => w.id < week.id && w.phase === week.phase && weekPassed(w.id) && phaseStatusOf(w.id) === "draft",
	)
	const isFirstOpenWeekOfPhase = weeks.find(w => w.phase === week.phase && !weekPassed(w.id))?.id === week.id
	const owedLine =
		isFirstOpenWeekOfPhase && owedWeek && !(week.phase === "design" && designDeadlinePassed)
			? `Week ${owedWeek.id} is still owed – you can still submit what you have${week.phase === "design" && designDeadlineShown ? ` until ${designDeadlineShown}` : ""}`
			: null
	// A week-extension grant on the first open week of a phase is how a late joiner's passed weeks were reopened
	// (onboarding grants them, `grantLateJoinerWindows`), so the banner says so instead of leaving the reopened week unexplained.
	const closes = weekClosesAtMs(week.id)
	const lateLine =
		isFirstOpenWeekOfPhase
		&& weekExtension(week.id) === "week"
		&& closes !== null
		&& nowDate !== null
		&& closes > nowDate.getTime()
			? `You joined after this week closed, so it was reopened for you until ${formatDeadlineLocal(closes)} – its journal freezes then like everyone else's.`
			: null

	return (
		<div className="sticky top-16 z-10 -mx-1 px-1 pt-4 pb-3" data-week-banner="">
			<div className="relative">
				<div
					aria-hidden="true"
					className="torn absolute inset-0 rounded [box-shadow:0_3px_6px_rgba(28,26,89,.12),_0_16px_34px_-18px_rgba(28,26,89,.5)]"
					style={{ background: week.accent }}
				/>
				{/* Text takes `onAccent`: navy on every week but music, whose magenta is the only fill white reads on. It was white throughout, 1.98:1 on the orange week and 2.37 on the sky one. */}
				<div
					className="relative flex items-center gap-3 px-5 py-3.5 sm:gap-5 sm:px-7 sm:py-4"
					style={{ color: onAccent(week.accent).text }}
				>
					<div className="min-w-0 flex-1">
						<p className="label">
							Week {week.id}/10 · {week.phase === "design" ? "Design" : "Build"}
						</p>
						<h2 className="mt-0.5 truncate text-[1.25rem] leading-none font-extrabold tracking-[-0.025em] sm:text-[1.75rem]">
							{week.headline}
						</h2>
						<p className="mt-1.5 hidden max-w-[52ch] text-[0.82rem] leading-snug sm:block">{week.summary}</p>
						{handsIn && <p className="hand mt-1 hidden max-w-[52ch] text-[0.8rem] leading-snug sm:block">{handsIn}</p>}
						{statusLine && (
							<p className="mt-1 hidden max-w-[52ch] text-[0.8rem] leading-snug font-semibold sm:block">{statusLine}</p>
						)}
						{owedLine && (
							<p className="mt-1 hidden max-w-[52ch] text-[0.8rem] leading-snug font-semibold sm:block">{owedLine}</p>
						)}
						{lateLine && (
							<p className="mt-1 hidden max-w-[52ch] text-[0.8rem] leading-snug font-semibold sm:block">{lateLine}</p>
						)}
					</div>
					{/* Square, where the drawn scene was 5:4, and a size up from its 64/74 height: the painting sits inside its own canvas with a margin, so at the old height it read smaller than the scene it replaces. `sticker-shadow` rather than a plain drop, because a die-cut sticker is exactly what that shadow is for. */}
					<WeekPainting
						className="sticker-shadow hidden h-19 w-19 shrink-0 sm:block md:h-22 md:w-22"
						sizes="(min-width: 768px) 88px, 76px"
						theme={week.theme}
					/>
					<div className="flex shrink-0 flex-col items-end gap-1.5">
						<span
							className="label rounded-full px-2.5 py-1 tabular-nums"
							style={{ background: onAccent(week.accent).pill }}
						>
							{done}/{week.checkpoints.length}
						</span>
						{index === 0 && <IconChevronsUp aria-hidden="true" className="hidden text-lg opacity-70 sm:block" />}
					</div>
				</div>
			</div>
		</div>
	)
}
