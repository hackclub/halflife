"use client"

import Link from "next/link"

import { IconCamera, IconClock, IconPencil, IconWarning } from "@/components/platform/icons"
import { useNow } from "@/lib/browser-state"
import { MIN_PROJECT_DESCRIPTION_CHARS } from "@/lib/config/program"
import { cx } from "@/lib/cx"
import { formatDeadlineLocal } from "@/lib/deadline"
import { SUBMISSION_LIMIT } from "@/lib/resubmissions"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import { useStore } from "@/lib/store"
import { SubmitNotice } from "./submit-parts"
import type { SubmitSheet } from "./submit-sheet"

/** Inside this long before a week locks, the sheet says so: a hand-in after the lock is refused. */
const CLOSING_SOON_MS = 6 * 60 * 60 * 1000

/** How long is left before the week locks, said in hours and minutes, for a banner. */
function timeLeft(ms: number): string {
	const minutes = Math.ceil(ms / 60_000)
	if (minutes < 60) return `${minutes} min`
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** A banner for the last hours before the week locks, when there are any left to warn about. */
function ClosingNotice({ weekId }: { weekId: number }) {
	const { weekClosesAtMs } = useStore()
	// The clock ticks on its own, so the notice clears itself when the last hour runs out without the maker having to reload. Until it lands (server render, first paint) there is nothing to warn with yet.
	const nowDate = useNow(60_000)
	const closes = weekClosesAtMs(weekId)
	if (closes === null || nowDate === null) return null
	const left = closes - nowDate.getTime()
	if (left <= 0 || left > CLOSING_SOON_MS) return null
	return (
		<SubmitNotice
			icon={<IconWarning className="mt-0.5 shrink-0 text-xl text-gold-ink" />}
			title={`This week locks in ${timeLeft(left)}.`}
			tone="gold"
		>
			Hand it in now. A submission after the lock is refused, and it will not be taken in next week.
		</SubmitNotice>
	)
}

/** A live extension on this hand-in, said out loud: the countdown already moves, but nothing until now told the maker why, or whose grant it is. */
function ExtensionNotice({ weekId }: { weekId: number }) {
	const { weekClosesAtMs, weekExtension } = useStore()
	const nowDate = useNow(60_000)
	const kind = weekExtension(weekId)
	const closes = weekClosesAtMs(weekId)
	if (
		nowDate === null
		|| closes === null
		|| closes <= nowDate.getTime()
		|| (kind !== "account" && kind !== "project" && kind !== "week")
	)
		return null
	const on = kind === "account" ? "your account" : kind === "project" ? "this project" : "this week"
	return (
		<SubmitNotice
			icon={<IconClock className="mt-0.5 shrink-0 text-xl text-gold-ink" />}
			title="You have an extension on this hand-in."
			tone="gold"
		>
			Granted on {on}, it keeps this open until {formatDeadlineLocal(closes)} – past this week&rsquo;s Sunday close.
		</SubmitNotice>
	)
}

/** A link to the project page that also closes the sheet, as every banner's jump to the project does. */
function ProjectLink({ label, onClick, projectId }: { label: string; onClick(): void; projectId: string }) {
	return (
		<Link
			className="text-violet-deep underline decoration-dashed underline-offset-4 hover:text-navy"
			href={`/projects/${projectId}`}
			onClick={onClick}
		>
			{label}
		</Link>
	)
}

/**
 * The banners above the steps: why this hand-in is different, and what still blocks it.
 *
 * Every step reads the same set, because a maker who is short on hours or missing a cover should find that out before working through the checklist, not after.
 */
export function SubmitNotices({ sheet }: { sheet: SubmitSheet }) {
	const {
		descriptionLength,
		descriptionReady,
		hasCover,
		owed,
		outOfSubmissions,
		project,
		resubmitting,
		starterDescriptionReady,
		submissionsLeft,
		submissionsUsed,
		week,
	} = sheet
	return (
		<>
			<ClosingNotice weekId={week.id} />
			<ExtensionNotice weekId={week.id} />
			{resubmitting && (
				<SubmitNotice
					icon={
						<IconWarning
							className={cx("mt-0.5 shrink-0 text-xl", outOfSubmissions ? "text-coral-deep" : "text-gold-ink")}
						/>
					}
					title={
						outOfSubmissions
							? `All ${SUBMISSION_LIMIT} submissions for this phase are used.`
							: `Submission ${submissionsUsed + 1} of ${SUBMISSION_LIMIT} for this phase`
					}
					tone={outOfSubmissions ? "coral" : "gold"}
				>
					{outOfSubmissions ? (
						<>
							It stays returned for now. If you think this review is wrong, open a ticket in{" "}
							<a
								className="text-violet-deep underline decoration-dashed underline-offset-4 hover:text-navy"
								href={HELP_CHANNEL_URL}
								rel="noopener noreferrer"
								target="_blank"
							>
								#half-life-help
							</a>
							{"; you cannot submit it again. "}
						</>
					) : submissionsLeft === 1 ? (
						"This is your last one. If it comes back needing changes again, you cannot submit it. "
					) : (
						`${submissionsLeft - 1} left after this one. `
					)}
					{project && (
						<ProjectLink label="Go to project page" onClick={() => sheet.closeSheet()} projectId={project.id} />
					)}
				</SubmitNotice>
			)}

			{/* On every step, not just the last one: a maker who is short on hours should find that out before working through the checklist, not after. It warns and does not block – the hours needed for a printer at all are the trail's gate, and this is the gap to the one they chose. */}
			{!hasCover && (
				<SubmitNotice
					icon={<IconCamera className="mt-0.5 shrink-0 text-xl text-coral-deep" />}
					title={project ? `${project.name} needs a cover image.` : "Your project needs a cover image."}
				>
					Upload a photo or screenshot of the project on that project&apos;s page before you can submit. Covers are per
					project, so a cover uploaded elsewhere does not count.{" "}
					{project && (
						<ProjectLink label="Go to project page" onClick={() => sheet.closeSheet()} projectId={project.id} />
					)}
				</SubmitNotice>
			)}

			{!descriptionReady && (
				<SubmitNotice
					icon={<IconPencil className="mt-0.5 shrink-0 text-xl text-coral-deep" />}
					title={project ? `${project.name} needs a longer description.` : "Your project needs a longer description."}
				>
					A reviewer decides from the description, so it needs at least {MIN_PROJECT_DESCRIPTION_CHARS} characters. You
					have {descriptionLength}.{" "}
					{project && (
						<ProjectLink label="Edit the description" onClick={() => sheet.closeSheet()} projectId={project.id} />
					)}
				</SubmitNotice>
			)}

			{!starterDescriptionReady && (
				<SubmitNotice
					icon={<IconPencil className="mt-0.5 shrink-0 text-xl text-coral-deep" />}
					title={
						project
							? `${project.name} still has the starter's description.`
							: "This project still has the starter's description."
					}
				>
					Write your own description. Say what you changed, why you made it, and what makes it yours.{" "}
					{project && (
						<ProjectLink label="Edit the description" onClick={() => sheet.closeSheet()} projectId={project.id} />
					)}
				</SubmitNotice>
			)}

			{owed > 0 && (
				<SubmitNotice
					icon={<IconWarning className="mt-0.5 shrink-0 text-xl text-coral-deep" />}
					title="You're a little behind on your printer goal."
				>
					Spend some more time on it! You are <span className="font-bold text-navy tabular-nums">{owed}</span>{" "}
					{owed === 1 ? "coin" : "coins"} behind the pace for a{" "}
					<span className="font-bold text-navy">{sheet.goal.name}</span>. You can still submit it, and a bigger week
					later makes it up.
				</SubmitNotice>
			)}
		</>
	)
}
