"use client"

import { useEffect, useRef, useState } from "react"
import { formatDuration, formatHours, isVideoUrl, parseDuration } from "@/components/review/format"
import { useDraft } from "@/components/review/hooks"
import { ImageGallery } from "@/components/review/ImageGallery"
import { clamp, play } from "@/components/review/lapsePlayer"
import { useMediaSrc, useReviewRuntime } from "@/components/review/runtime"
import { TimelapsePlayer } from "@/components/review/TimelapsePlayer"
import { Paper } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { ReviewDetail, ReviewEntry } from "@/lib/review-platform/types"

/**
 * Fabricate's whole-project deflation: one final time for the phase and an account of what was cut and why, instead of a time per entry.
 *
 * While the ship is in review both are drafts, kept across a reload like the rest of the decision: the account is the decision's hours justification. The decision records them on the review (`projectHours` and `deflationReason`), and on an approval the time is the hours override, which replaces the computed total outright – so entry deflations made before the switch are what "counted before this" starts from. A resubmission with no new journal entries starts from the last one (`carriedDeflation`).
 */
export function useProjectDeflation(detail: ReviewDetail): {
	/** Back to what the page started from: the carried deflation, or nothing. */
	clear(): void
	on: boolean
	/** The final time in seconds; null when the box is empty, NaN when it doesn't parse. */
	seconds: number | null
	setOn(on: boolean): void
	setTime(text: string): void
	time: string
} {
	const carried = detail.ship.carriedDeflation ?? null
	const draft = (field: string): string => `submission:${detail.ship.id}:${field}`
	const [mode, setMode, clearMode] = useDraft(draft("deflation-mode"), carried ? "project" : "")
	const [time, setTime, clearTime] = useDraft(
		draft("project-time"),
		carried ? formatDuration(Math.round(carried.hours * 3600)) : "",
	)
	return {
		clear: () => {
			clearMode()
			clearTime()
		},
		on: mode === "project",
		seconds: typedSeconds(time),
		setOn: next => setMode(next ? "project" : ""),
		setTime,
		time,
	}
}

/** The decision's hours justification, which a whole-project deflation's account is. Starts from a carried deflation's account. */
export const useHoursJustification = (detail: ReviewDetail): readonly [string, (value: string) => void, () => void] =>
	useDraft(`submission:${detail.ship.id}:hours-justification`, detail.ship.carriedDeflation?.note ?? "")

/** The seconds a box holds: null when empty, NaN when it isn't a time. */
const typedSeconds = (time: string): number | null => (time.trim() === "" ? null : (parseDuration(time) ?? Number.NaN))

const claimedSecondsOf = ({ breakdown }: ReviewDetail): number =>
	Math.round((breakdown.journalHoursClaimed + breakdown.hackatimeHours) * 3600)

/** The time and account boxes, with what was reported and how much the time cuts. */
function ProjectTimeFields({
	baseSeconds,
	claimedSeconds,
	lapseLabel,
	note,
	setNote,
	setTime,
	time,
}: {
	baseSeconds: number
	claimedSeconds: number
	lapseLabel: string
	note: string
	setNote(value: string): void
	setTime(value: string): void
	time: string
}) {
	const seconds = typedSeconds(time)
	const finalSeconds = seconds === null || Number.isNaN(seconds) ? baseSeconds : seconds
	return (
		<div className="entry-review project-time__form">
			<div className="form__actions">
				<label className="field__label" htmlFor="project-time">
					Count as
				</label>
				<input
					className="field__input"
					id="project-time"
					onBlur={() => {
						if (seconds !== null && !Number.isNaN(seconds)) setTime(formatDuration(seconds))
					}}
					onChange={e => setTime(e.target.value)}
					placeholder={formatDuration(baseSeconds)}
					style={{ width: "7rem" }}
					title="Hours and minutes, like 2h 30m, or hours, like 2.5"
					value={time}
				/>
				{seconds !== null && Number.isNaN(seconds) ? (
					<span className="field__error" role="alert">
						Use hours and minutes, like 2h 30m or 2.5
					</span>
				) : null}
			</div>
			<p className="field__hint">
				{formatDuration(claimedSeconds)} reported
				{baseSeconds === claimedSeconds ? "" : ` · ${formatDuration(baseSeconds)} counted before this`}
				{lapseLabel}
			</p>
			{finalSeconds > claimedSeconds ? (
				<p className="field__hint tone-warn" role="status">
					More than the {formatDuration(claimedSeconds)} reported
				</p>
			) : null}
			{finalSeconds < claimedSeconds ? (
				<p className="field__hint">{formatDuration(claimedSeconds - finalSeconds)} deflated</p>
			) : null}
			<label className="field__label" htmlFor="project-deflation-note">
				What was deflated and why
			</label>
			<textarea
				className="field__textarea"
				id="project-deflation-note"
				onChange={e => setNote(e.target.value)}
				placeholder="Which entries or hours were cut and why. Goes in the YSWS justification as the reason."
				rows={3}
				value={note}
			/>
			{note.trim() ? null : <p className="field__hint tone-warn">Needed to approve.</p>}
		</div>
	)
}

/** The whole project's time while the ship is in review: drafts the decision sends. */
export function ProjectTimeReview({
	detail,
	hoursJustification,
	lapseLabel,
	setHoursJustification,
}: {
	detail: ReviewDetail
	hoursJustification: string
	lapseLabel: string
	setHoursJustification(value: string): void
}) {
	const { setTime, time } = useProjectDeflation(detail)
	return (
		<Paper className="project-time" title="Whole project time" variant="tight">
			{detail.ship.carriedDeflation ? (
				<p className="field__hint">Carried over from the last review, since no journal entry was written after it.</p>
			) : null}
			<ProjectTimeFields
				baseSeconds={Math.round(detail.breakdown.computedTotal * 3600)}
				claimedSeconds={claimedSecondsOf(detail)}
				lapseLabel={lapseLabel}
				note={hoursJustification}
				setNote={setHoursJustification}
				setTime={setTime}
				time={time}
			/>
		</Paper>
	)
}

/**
 * The whole project's time on a decided ship: what it was approved at and why, and – on the viewer's own approval, until T2 sends it on – a new time and account that re-pay it (see `adjustApprovedHours`).
 *
 * Nothing is written until the reviewer re-pays, as on the per-entry journal: every write moves the maker's coins.
 */
export function ProjectTimeDecided({ detail, lapseLabel }: { detail: ReviewDetail; lapseLabel: string }) {
	const runtime = useReviewRuntime()
	const { confirm, dialog } = useReviewConfirm()
	const { decision } = detail.ship
	const savedSeconds = Math.round((decision?.projectHours ?? 0) * 3600)
	const savedNote = decision?.deflationReason ?? ""
	const [time, setTime] = useState(formatDuration(savedSeconds))
	const [note, setNote] = useState(savedNote)
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
	const seconds = typedSeconds(time)
	const changed = !Object.is(seconds, savedSeconds) || note !== savedNote
	const invalid = seconds === null || Number.isNaN(seconds) || !note.trim()

	if (!detail.ship.canAdjustHours)
		return (
			<Paper title="Whole project time" variant="tight">
				<p>
					{formatDuration(claimedSecondsOf(detail))} reported · {formatDuration(savedSeconds)} counted
				</p>
				<p style={{ whiteSpace: "pre-wrap" }}>{savedNote || "—"}</p>
			</Paper>
		)

	async function repay(): Promise<void> {
		if (seconds === null || Number.isNaN(seconds)) return
		const sure = await confirm({
			confirmLabel: "Re-pay",
			message:
				"The approval stays and the maker isn't messaged. Their coins for it are reconciled to the new time, and the unified justification is written again from it, replacing any hand edits to it.",
			title: `Re-pay this approval at ${formatDuration(seconds)}?`,
		})
		// Null on cancel; confirming with no input field gives the empty string.
		if (sure === null) return
		setBusy(true)
		setMessage(null)
		try {
			const outcome = await runtime.adjustHours(detail.ship.id, [], {
				hours: Math.round((seconds / 3600) * 1000) / 1000,
				note: note.trim(),
			})
			setMessage({
				error: false,
				text: `Re-paid at ${formatHours(outcome.approvedHours)}.${outcome.unrecovered > 0 ? ` ${outcome.unrecovered} coins were already spent and couldn't be taken back.` : ""}`,
			})
			runtime.refresh()
		} catch (err) {
			setMessage({ error: true, text: err instanceof Error ? err.message : "Couldn't re-pay this approval" })
		} finally {
			setBusy(false)
		}
	}

	return (
		<Paper className="project-time" title="Whole project time" variant="tight">
			{dialog}
			<fieldset className="review-lock" disabled={busy}>
				<ProjectTimeFields
					baseSeconds={savedSeconds}
					claimedSeconds={claimedSecondsOf(detail)}
					lapseLabel={lapseLabel}
					note={note}
					setNote={setNote}
					setTime={setTime}
					time={time}
				/>
			</fieldset>
			<div className="form__actions">
				<button
					className="btn btn--sm"
					disabled={busy || invalid || !changed}
					onClick={() => void repay()}
					type="button"
				>
					Re-pay at new time
				</button>
				{message ? (
					<span className={message.error ? "field__error" : "field__hint"} role={message.error ? "alert" : "status"}>
						{message.text}
					</span>
				) : null}
			</div>
		</Paper>
	)
}

/** Every timelapse in the phase in one grid, each labelled with the entry it belongs to. ← and → move to the previous or next one and play it. */
export function ProjectLapses({ entries }: { entries: readonly ReviewEntry[] }) {
	const mediaSrc = useMediaSrc()
	const grid = useRef<HTMLDivElement>(null)
	const current = useRef(-1)
	const lapses = entries.flatMap(entry => entry.timelapseUrls.map(url => ({ entry, url })))

	useEffect(() => {
		const root = grid.current
		if (!root || lapses.length === 0) return
		const items = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".project-lapses__item")]
		// Whichever lapse was played last, by click or key, is where the arrows move on from.
		const onPlay = (e: Event): void => {
			const t = e.target
			if (!(t instanceof Node)) return
			const i = items().findIndex(item => item.contains(t))
			if (i !== -1) current.current = i
		}
		// Captured on the window so the arrows switch lapses even while a player, which would otherwise seek with them, has focus.
		const onKey = (e: KeyboardEvent): void => {
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
			if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
			const t = e.target
			if (t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, select"))) return
			e.preventDefault()
			e.stopPropagation()
			const list = items()
			const next = clamp(current.current + (e.key === "ArrowRight" ? 1 : -1), 0, list.length - 1)
			if (next === current.current) return
			current.current = next
			for (const v of root.querySelectorAll("video")) v.pause()
			const item = list[next]
			if (!item) return
			item.scrollIntoView({ behavior: "smooth", block: "center" })
			const video = item.querySelector("video")
			if (!video) return
			;(item.querySelector<HTMLElement>(".lapse-player") ?? video).focus({ preventScroll: true })
			play(video)
		}
		root.addEventListener("play", onPlay, true)
		window.addEventListener("keydown", onKey, true)
		return () => {
			root.removeEventListener("play", onPlay, true)
			window.removeEventListener("keydown", onKey, true)
		}
	}, [lapses.length])

	if (lapses.length === 0) return <p className="field__hint">No timelapses linked.</p>
	return (
		<div className="project-lapses" ref={grid}>
			{lapses.map(({ entry, url }) => (
				<div className="project-lapses__item" key={`${entry.id}:${url}`}>
					<p className="project-lapses__label">
						<a href={`#review-entry-${entry.id}`}>{entry.title.trim() || entry.date}</a>
						<span className="entry__date">
							{entry.title.trim() ? ` ${entry.date} ·` : ""} {formatDuration(entry.secondsSpent)} reported
						</span>
					</p>
					{isVideoUrl(url) ? (
						// biome-ignore lint/a11y/useMediaCaption: a participant upload, and there is no caption file to point a track at.
						<video className="entry__lapse-video" controls playsInline preload="none" src={mediaSrc(url)} />
					) : (
						<TimelapsePlayer defaultOpen playable url={url} />
					)}
				</div>
			))}
		</div>
	)
}

/** An entry with its timelapses left to the grid above and smaller pictures, so the whole journal reads at once. */
export function CompactEntry({ entry }: { entry: ReviewEntry }) {
	const title = entry.title.trim()
	const lapses = entry.timelapseUrls.length
	return (
		<div id={`review-entry-${entry.id}`}>
			<Paper
				actions={
					<span className="entry__time">
						{formatDuration(entry.secondsSpent)}
						{entry.approvedSeconds !== null && entry.approvedSeconds !== entry.secondsSpent ? (
							<span className="entry__date"> → {formatDuration(entry.approvedSeconds)} counted</span>
						) : null}
					</span>
				}
				className="entry--compact"
				meta={title ? entry.date : null}
				title={title || entry.date}
				variant="tight"
			>
				{entry.bodyHtml ? (
					<div className="user-md" dangerouslySetInnerHTML={{ __html: entry.bodyHtml }} />
				) : (
					<p className="field__hint">No write-up.</p>
				)}
				<ImageGallery urls={entry.imageUrls} />
				<p className="field__hint">{lapses ? `${lapses} timelapse${lapses === 1 ? "" : "s"} above` : "No timelapse"}</p>
				{entry.reviewerNote ? <p className="field__hint">Note: {entry.reviewerNote}</p> : null}
			</Paper>
		</div>
	)
}
