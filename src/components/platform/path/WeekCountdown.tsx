"use client"

import { IconClock } from "@/components/platform/icons"
import { onAccent } from "@/components/platform/ui"
import { useClock, useNow } from "@/lib/browser-state"
import { formatDeadlineLocal } from "@/lib/deadline"
import { COUNTDOWN_UNITS, type CountdownParts, countdownFigure, countdownParts } from "@/lib/site/countdown"
import { useStore } from "@/lib/store"
import type { Week } from "@/lib/types"

/**
 * What each hard deadline stops. The plate names the action rather than the deadline, because "build" also means a project's build week, which stays open for new projects after the design deadline. The label, the pill and the consequence line all say the same thing, so the two plates read differently at a glance and in a screen reader.
 */
export const DEADLINE_COPY = {
	build: {
		label: "Build work closes in",
		note: "Build work stops for every project after this.",
		pill: "build work closes",
		words: "left for build work",
	},
	design: {
		label: "Designs close in",
		note: "No new designs or hand-ins after this.",
		pill: "designs close",
		words: "left to hand in designs",
	},
} as const

/**
 * The ms left to a moment, null until mounted, refreshed each second. The server render and the first paint both see null, so the figures are placeholders until an effect has run.
 */
function useRemaining(closesAt: number): number | null {
	const now = useNow()
	return now === null ? null : closesAt - now.getTime()
}

/**
 * A countdown plate on the trail: the figures on the week's accent, a label above them, a line under them saying what the deadline stops, and the deadline in a pill below. The ongoing week's countdown and the build deadline that closes each build week both draw it, so the two read as the same kind of object.
 *
 * The figures are split into units rather than printed as one string so each is its own column with its label beneath, the figure-leads/words-follow shape the site's countdown uses. They are hidden from a screen reader, which gets the same count in words plus the deadline itself rather than four numbers changing every second.
 *
 * The plate draws nothing for the placeholder's width: `--` holds the width a real figure takes, so nothing on the trail jumps when the count lands.
 */
export function DeadlinePlate({
	accent,
	closesAt,
	deadline,
	label,
	note,
	pill: pillText,
	words,
}: Readonly<{
	accent: string
	closesAt: number
	/** The deadline as people read it, or null when there is none to name. */
	deadline: string | null
	label: string
	/** What the deadline stops, in a line under the figures. Omitted for a plate that is not a hard deadline. */
	note?: string
	/** The word that sits before the deadline in the pill, e.g. "closes". */
	pill: string
	/** The count in words, for a screen reader; `parts` is null until the first tick. */
	words(parts: CountdownParts | null): string
}>) {
	const remaining = useRemaining(closesAt)
	const parts = remaining === null ? null : countdownParts(remaining)
	const { text, pill } = onAccent(accent)
	// The pill names the close in the reader's own timezone once mounted (the server string until then, so first paint matches).
	const shownDeadline = deadline ? (remaining === null ? deadline : formatDeadlineLocal(closesAt)) : deadline

	return (
		<div className="mt-8 flex justify-center px-1">
			{/* `px-4` on the narrowest trail: the four unit columns and their gaps come to about 280px, which has to clear a 320px phone. */}
			<div className="relative px-4 py-4 text-center sm:px-8" style={{ color: text }}>
				{/* The tear belongs on the fill, not on the type: the same split the week banner uses, so the plate's edge is torn tape and the figures inside it stay crisp. */}
				<div
					aria-hidden="true"
					className="torn absolute inset-0 rounded [box-shadow:0_3px_6px_rgba(28,26,89,.12),_0_16px_34px_-18px_rgba(28,26,89,.5)]"
					style={{ background: accent }}
				/>
				<div className="relative">
					<p className="label flex items-center justify-center gap-1.5">
						<IconClock aria-hidden="true" className="text-[0.95rem]" />
						{label}
					</p>
					<div
						aria-hidden="true"
						className="mt-1.5 flex items-start justify-center gap-2 font-extrabold tabular-nums sm:gap-4"
					>
						{COUNTDOWN_UNITS.map(unit => (
							<span className="flex min-w-0 flex-col items-center" key={unit.key}>
								<span className="text-[1.9rem] leading-none tracking-[-0.03em] sm:text-[2.7rem]">
									{countdownFigure(parts, unit.key)}
								</span>
								{/* The labels, not the figures, are what the four columns cannot go below – "MINUTES" is the widest word here – so they are the ones that shrink on a phone. */}
								<span className="label mt-1.5 text-[0.62rem] sm:text-[0.78rem]" style={{ opacity: 0.7 }}>
									{unit.label}
								</span>
							</span>
						))}
					</div>
					<p className="sr-only">{words(parts)}</p>
					{note && <p className="mt-2 text-[0.82rem] font-semibold">{note}</p>}
					{deadline && (
						<p className="label mt-2 rounded-[999px] p-[0.3rem_0.9rem]" style={{ background: pill }}>
							{pillText} {shownDeadline}
						</p>
					)}
				</div>
			</div>
		</div>
	)
}

/**
 * How long is left in the week being lived, as the biggest figure on the trail.
 *
 * It sits under that week's last node, where the eye already goes looking for how the week ends, and it wears the week's own accent – the banner's ground a few hundred pixels up – so it reads as part of the week rather than as a widget dropped onto the page.
 *
 * Only the ongoing week draws it. A week that has not opened is greyed out and a week past its Sunday is history, so an early or a late countdown is worse than none: it would name a deadline that is not the one anybody is racing.
 *
 * - **Ends cleanly.** At zero the store's own week timer flips `weekPassed` (store.tsx re-arms its clock for the next boundary), the gate above closes and the plate goes away – rather than counting up into negative days, which is what a tab left open overnight would otherwise show.
 *
 * - **Says whose deadline it is.** A week can be open past its own Sunday because of an extension, and the extension's target week is not always the week the plate sits under: an account-wide extension reaches every week, so a later week's plate would otherwise name a day that is not its own Sunday. When the deadline is an extension the plate says so – the week's own project's or the week's own by name, the account's as "your extension" – rather than claiming the week closes then.
 */
export function WeekCountdown({ week }: { week: Week }) {
	const { weekStarted, weekPassed, weekClosesAtMs, weekDeadline, weekExtension } = useStore()
	const closesAt = weekClosesAtMs(week.id)
	// Whether this deadline is the week's own Sunday or an extension of it, and whose: the week's own project's, or the account's (which reaches every week, so a later week's plate would otherwise read as that week closing on a day that is not its Sunday).
	const extension = weekExtension(week.id)
	const ongoing = weekStarted(week.id) && !weekPassed(week.id) && closesAt !== null
	if (!ongoing || closesAt === null) return null

	const deadline = weekDeadline(week.id)
	const hard =
		extension === "deadline" || extension === "build"
			? DEADLINE_COPY[extension === "deadline" ? "design" : "build"]
			: null
	const label =
		hard?.label
		?? (extension === "project" || extension === "week"
			? `Week ${week.id} extension ends in`
			: extension === "account"
				? "Your extension ends in"
				: `Week ${week.id} closes in`)
	const pill = hard?.pill ?? (extension === null ? "closes" : "extension ends")
	const words = (parts: CountdownParts | null): string => {
		if (hard)
			return parts === null
				? `${hard.label.replace(" in", "")} ${deadline ?? "this week"}.`
				: `${parts.days} days and ${parts.hours} hours ${hard.words}, which closes ${deadline ?? "this week"}.`
		if (extension === null)
			return parts === null
				? `Week ${week.id} closes ${deadline ?? "this week"}.`
				: `${parts.days} days and ${parts.hours} hours left in week ${week.id}, which closes ${deadline ?? "this week"}.`
		return parts === null
			? `${extension === "project" ? `Week ${week.id}'s` : "Your"} extension ends ${deadline ?? "this week"}.`
			: `${parts.days} days and ${parts.hours} hours left on ${extension === "project" ? `week ${week.id}'s` : "your"} extension, which ends ${deadline ?? "this week"}.`
	}

	return (
		<DeadlinePlate
			accent={week.accent}
			closesAt={closesAt}
			deadline={deadline}
			label={label}
			note={hard?.note}
			pill={pill}
			words={words}
		/>
	)
}

/**
 * The design deadline, at the end of every design week.
 *
 * The build deadline closes the build weeks, so each of those ends naming it (see `BuildDeadlineLine`). The design deadline is the same kind of fact one half of the trail earlier: it closes the design weeks for everyone, whatever extension a week carries, so every design week ends with it – including one that has passed, whose Submit can still take a late hand-in until this moment. The build weeks keep to the build deadline, so no week ever draws both.
 *
 * A week whose own countdown already names this deadline draws it there, so this steps aside rather than printing the same date twice.
 */
export function DesignDeadlineLine({ week }: { week: Week }) {
	const { designDeadline, designDeadlineAt, designDeadlinePassed, weekExtension } = useStore()
	// The store's clock only moves at week boundaries, so the second the deadline passes is the tick's job, not its.
	const now = useClock()
	if (week.phase !== "design" || designDeadline === null || designDeadlineAt === null || designDeadlinePassed)
		return null
	if (now !== null && now.getTime() >= designDeadlineAt) return null
	if (weekExtension(week.id) === "deadline") return null

	const copy = DEADLINE_COPY.design
	return (
		<DeadlinePlate
			accent={week.accent}
			closesAt={designDeadlineAt}
			deadline={designDeadline}
			label={copy.label}
			note={copy.note}
			pill={copy.pill}
			words={parts =>
				parts === null
					? `${copy.label.replace(" in", "")} ${designDeadline}.`
					: `${parts.days} days and ${parts.hours} hours ${copy.words}, which closes ${designDeadline}.`
			}
		/>
	)
}

/**
 * The build deadline, at the end of every build week whose countdown is not running, drawn as a countdown plate in the same style as the design sections'. The build weeks all close on one day, so each week's end counts down to it. The week that is running already has its own plate, which counts to the same deadline, so this stays out of its way there.
 */
export function BuildDeadlineLine({ week }: { week: Week }) {
	const { weekStarted, weekPassed, weekClosesAtMs, weekDeadline } = useStore()
	if (week.phase !== "build") return null
	const closesAt = weekClosesAtMs(week.id)
	const ongoing = weekStarted(week.id) && !weekPassed(week.id) && closesAt !== null
	const deadline = weekDeadline(week.id)
	if (ongoing || closesAt === null || deadline === null) return null

	const copy = DEADLINE_COPY.build
	return (
		<DeadlinePlate
			accent={week.accent}
			closesAt={closesAt}
			deadline={deadline}
			label={copy.label}
			note={copy.note}
			pill={copy.pill}
			words={parts =>
				parts === null
					? `${copy.label.replace(" in", "")} ${deadline}.`
					: `${parts.days} days and ${parts.hours} hours ${copy.words}, which closes ${deadline}.`
			}
		/>
	)
}
