"use client"

import { IconClock } from "@/components/platform/icons"
import { DEADLINE_COPY } from "@/components/platform/path/WeekCountdown"
import { onAccent } from "@/components/platform/ui"
import { useClock } from "@/lib/browser-state"
import { cx } from "@/lib/cx"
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
	return { deadline: designDeadline, parts: remaining === null ? null : countdownParts(remaining) }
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
	const { pill, text } = onAccent(ACCENT)

	return (
		<div
			className={cx(
				"fixed right-3 bottom-20 z-30 w-48 drop-shadow-[0_10px_18px_rgba(28,26,89,0.28)] sm:w-52 lg:w-56 xl:top-20 xl:bottom-auto",
				"transition-[right] duration-[420ms] ease-out-expo motion-reduce:transition-none",
				// The rail is w-79 (19.75rem) and 2xl:w-88 (22rem); a clear rem beside it is the gap the panels use.
				besideRail ? "xl:right-[20.75rem] 2xl:right-[23rem]" : "xl:right-6",
			)}
		>
			<div className="relative px-3.5 py-3.5 text-center">
				<div aria-hidden="true" className="torn absolute inset-0 rounded-[16px]" style={{ background: ACCENT }} />
				<div className="relative" style={{ color: text }}>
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
					<p className="sr-only">{spoken(design.deadline, design.parts)}</p>
					<p
						className="label mt-2 rounded-full px-2 py-1 text-[0.68rem] lg:text-[0.72rem]"
						style={{ background: pill }}
					>
						{design.deadline}
					</p>
				</div>
			</div>
		</div>
	)
}
