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
 * The trail ends every week naming this date, but those are only read by someone scrolling the map – and the deadline closes every design at once, so it is a fact about the program rather than about one week. Here it sits beside the nav on a laptop and in a strip under the header on a phone, counting down in the same voice as the trail's plates: a week's own countdown says when the week ends, and this says when designs stop for good.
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
 * The pinned card, in the left rail from lg: what is left, and the date it is leaving for.
 */
export function DesignDeadlineCard({ className }: { className?: string }) {
	const design = useDesignDeadline()
	if (design === null) return null
	const { pill, text } = onAccent(ACCENT)

	return (
		<div className={cx("relative px-4 py-4 text-center", className)}>
			<div aria-hidden="true" className="torn absolute inset-0 rounded-[16px]" style={{ background: ACCENT }} />
			<div className="relative" style={{ color: text }}>
				<p className="label flex items-center justify-center gap-1.5">
					<IconClock aria-hidden="true" className="text-[0.95rem]" />
					{DEADLINE_COPY.design.label}
				</p>
				<p aria-hidden="true" className="mt-2 text-[1.3rem] leading-none font-extrabold tabular-nums">
					{clockText(design.parts)}
				</p>
				<p className="sr-only">{spoken(design.deadline, design.parts)}</p>
				<p className="label mt-2.5 rounded-full px-2 py-1" style={{ background: pill }}>
					{design.deadline}
				</p>
			</div>
		</div>
	)
}

/**
 * The same countdown as one line under the header on a phone, where there is no rail to pin it to. It stays with the header as the page scrolls, so the deadline is never more than a glance away.
 *
 * A fixed 2rem tall and never wrapping: the trail's sticky week banner parks below it (see `WeekBanner`), so the strip cannot change height without moving the banner with it.
 */
export function DesignDeadlineStrip() {
	const design = useDesignDeadline()
	if (design === null) return null
	const { text } = onAccent(ACCENT)

	return (
		<div className="sticky top-16 z-20 h-8 lg:hidden" style={{ background: ACCENT, color: text }}>
			<p className="label flex h-full items-center justify-center gap-2 px-3 text-[0.7rem] whitespace-nowrap">
				<span className="flex items-center gap-1.5">
					<IconClock aria-hidden="true" />
					{DEADLINE_COPY.design.label}
				</span>
				<span aria-hidden="true" className="text-[0.8rem] font-extrabold tabular-nums">
					{clockText(design.parts)}
				</span>
				<span className="sr-only">{spoken(design.deadline, design.parts)}</span>
			</p>
		</div>
	)
}
