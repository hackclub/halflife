"use client"

import { IconClock } from "@/components/platform/icons"
import { DEADLINE_COPY } from "@/components/platform/path/WeekCountdown"
import { onAccent } from "@/components/platform/ui"
import { useClock } from "@/lib/browser-state"
import { cx } from "@/lib/cx"
import { formatDeadlineLocal } from "@/lib/deadline"
import { countdownParts, pad2 } from "@/lib/site/countdown"
import { useStore } from "@/lib/store"

/**
 * The design deadline, pinned to the shell.
 *
 * The trail ends every week naming this date, but those are only read by someone scrolling the map – and the deadline closes every design at once, so it is a fact about the program rather than about one week. So it also rides a corner of the screen, over the page, counting down in the same voice as the trail's plates: a week's own countdown says when the week ends, and this says when designs stop for good.
 *
 * Gold, where the week plates wear their week's accent: it is the same gold the goal and the prize wear, and this is not a week's deadline but the one the whole design half is aimed at.
 *
 * - **Nothing when there is no deadline**, and nothing once it has passed: the program can run with the field empty, and a card counting to a date that is already gone would be worse than silence.
 * - **No hydration mismatch.** The figures are placeholders until the first tick, the same seam the header's event countdown and the trail's plates sit on. `designDeadlinePassed` comes from the store's clock, which is the server's at first paint, so the card never appears for a frame and then vanishes.
 * - **Hover or focus opens it.** Pointed at, the card widens, turns navy, and folds the counter away in favour of what the dates after it mean: the announcement that designs close for good on December 20 with no resubmissions after, that every project will be reviewed by December 27, and that builds are still due January 17. Those are the announcement's dates, so they are written in the card rather than read from the settings the counter reads – the review date exists in no setting at all, and the card itself is gone once the design deadline passes. The card is tabbable so a keyboard – and a touch tap, which focuses – opens it the same way a hover does; the announcement stays in the accessibility tree either way, folded to nothing rather than hidden from it.
 */
const ACCENT = "var(--color-gold)"

/**
 * The deadline as both placements need it: the date to name, and the figures to tick – null figures until the clock has run once.
 */
function useDesignDeadline(): { deadline: string; parts: ReturnType<typeof countdownParts> | null } | null {
	const { designDeadline, designDeadlineAt, designDeadlinePassed } = useStore()
	const now = useClock()
	if (designDeadline === null || designDeadlineAt === null || designDeadlinePassed) return null
	const remaining = now === null ? null : designDeadlineAt - now.getTime()
	// The store's clock only moves at week boundaries, so the moment the deadline passes, the tick is what hides it.
	if (remaining !== null && remaining <= 0) return null
	// Before the first tick the card cannot know the reader's zone, so it shows the programme-zone string; after it, the same instant in theirs.
	return {
		deadline: remaining === null ? designDeadline : formatDeadlineLocal(designDeadlineAt),
		parts: remaining === null ? null : countdownParts(remaining),
	}
}

/** `12d 04:33:12`, or placeholder dashes of the same width before the first tick. */
function clockText(parts: { days: number; hours: number; minutes: number; seconds: number } | null): string {
	return parts === null
		? "--d --:--:--"
		: `${parts.days}d ${pad2(parts.hours)}:${pad2(parts.minutes)}:${pad2(parts.seconds)}`
}

/** What a screen reader hears instead of the four rolling figures. */
function spoken(deadline: string, parts: { days: number; hours: number; minutes: number } | null): string {
	if (parts === null) return `${DEADLINE_COPY.design.label.replace(" in", "")} ${deadline}.`
	return `${parts.days} days and ${parts.hours} hours ${DEADLINE_COPY.design.words}, which closes ${deadline}.`
}

/**
 * The pinned card: a corner of the screen, over the page rather than in a column.
 *
 * Below xl it takes the bottom right, clear of the trail's own "current week" control in the bottom left and above the phone's tab bar. From xl it moves to the top right, and steps left of the status rail when that rail is open – beside the goal panel rather than on top of the Doomscroller.
 */
export function DesignDeadlineCard({ besideRail }: { besideRail: boolean }) {
	const design = useDesignDeadline()
	if (design === null) return null
	const { pill } = onAccent(ACCENT)

	return (
		<div
			className={cx(
				"group/deadline fixed right-3 bottom-20 z-30 w-48 rounded-[16px] outline-none drop-shadow-[0_10px_18px_rgba(28,26,89,0.28)] focus-visible:ring-2 focus-visible:ring-navy sm:w-52 lg:w-56 xl:top-20 xl:bottom-auto",
				"transition-[right,width] duration-[420ms] ease-out-expo motion-reduce:transition-none",
				// The rail is w-79 (19.75rem) and 2xl:w-88 (22rem); a clear rem beside it is the gap the panels use.
				besideRail ? "xl:right-[20.75rem] 2xl:right-[23rem]" : "xl:right-6",
				// Open – hovered, or focused through its tab stop – the card widens for the announcement it swaps the counter for. Even the phone step (w-72 beside right-3) still clears a 320px viewport.
				"hover:w-72 focus-within:w-72 sm:hover:w-80 sm:focus-within:w-80 lg:hover:w-96 lg:focus-within:w-96",
			)}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: focus is the keyboard and touch equivalent of the hover that opens the card; nothing is activated by it.
			tabIndex={0}
		>
			<div className="relative px-3.5 py-3.5">
				<div
					aria-hidden="true"
					className="torn absolute inset-0 rounded-[16px] bg-gold transition-colors duration-300 ease-out-expo group-hover/deadline:bg-navy group-focus-within/deadline:bg-navy motion-reduce:transition-none"
				/>
				<div className="relative text-navy transition-colors duration-300 ease-out-expo group-hover/deadline:text-cream group-focus-within/deadline:text-cream motion-reduce:transition-none">
					{/* The counter, folded shut when the card opens: the row collapses and fades while the announcement below takes its height, so the card grows into the wider shape rather than jumping to it. */}
					<div className="grid [grid-template-rows:1fr] transition-[grid-template-rows,opacity] duration-300 ease-out-expo group-hover/deadline:[grid-template-rows:0fr] group-hover/deadline:opacity-0 group-focus-within/deadline:[grid-template-rows:0fr] group-focus-within/deadline:opacity-0 motion-reduce:transition-none">
						<div className="min-h-0 overflow-hidden text-center">
							<p className="label flex items-center justify-center gap-1.5 text-[0.7rem] lg:text-[0.78rem]">
								<IconClock aria-hidden="true" className="text-[0.95rem]" />
								{DEADLINE_COPY.design.label}
							</p>
							<p
								aria-hidden="true"
								className="mt-1.5 text-[1.15rem] leading-none font-extrabold tabular-nums lg:text-[1.3rem]"
							>
								{clockText(design.parts)}
							</p>
							<p
								className="label mt-2 rounded-full px-2 py-1 text-[0.68rem] lg:text-[0.72rem]"
								style={{ background: pill }}
							>
								{design.deadline}
							</p>
						</div>
					</div>
					{/* What the dates after the counter mean, in the announcement's own order. The dates are gold on the navy the card opens into – the colour the counter wore – so the deadline still reads as the same card, opened rather than replaced. */}
					<div className="grid [grid-template-rows:0fr] opacity-0 transition-[grid-template-rows,opacity] duration-300 ease-out-expo group-hover/deadline:[grid-template-rows:1fr] group-hover/deadline:opacity-100 group-focus-within/deadline:[grid-template-rows:1fr] group-focus-within/deadline:opacity-100 motion-reduce:transition-none">
						<div className="min-h-0 overflow-hidden">
							<div className="flex flex-col gap-2 text-left text-[0.84rem] leading-relaxed font-semibold">
								<p>
									<strong className="text-gold">December 20:</strong> all design submissions are due. We will not accept
									submissions or resubmissions after that point, so all projects can be reviewed in time for build
									weeks.
								</p>
								<p>
									<strong className="text-gold">December 27:</strong> all projects will be reviewed, a week after the
									design deadline.
								</p>
								<p>
									<strong className="text-gold">January 17:</strong> all builds are still due.
								</p>
							</div>
						</div>
					</div>
					<p className="sr-only">{spoken(design.deadline, design.parts)}</p>
				</div>
			</div>
		</div>
	)
}
