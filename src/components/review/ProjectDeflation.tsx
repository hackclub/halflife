"use client"

import { useState } from "react"
import { adjustCopy } from "@/components/review/AdjustHours"
import { EntryBody, EntryLapses, EntryTime } from "@/components/review/EntryParts"
import { formatDuration, parseDuration, secondsToHours } from "@/components/review/format"
import { useDraft } from "@/components/review/hooks"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import { plural } from "@/lib/numbers"
import type { ReviewDetail, ReviewEntry } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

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
	const carried = detail.ship.carriedDeflation ?? decidedDeflation(detail)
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

/** The decision's hours justification, which a whole-project deflation's account is. Starts from a carried deflation's account, or the decided one's when the decision is being changed. */
export const useHoursJustification = (detail: ReviewDetail): readonly [string, (value: string) => void, () => void] => {
	const start = detail.ship.carriedDeflation ?? decidedDeflation(detail)
	return useDraft(`submission:${detail.ship.id}:hours-justification`, start?.note ?? "")
}

/** A decided ship's whole-project time and account, which changing the decision starts from, so the new decision doesn't drop it unseen. */
function decidedDeflation({ ship }: ReviewDetail): { hours: number; note: string } | null {
	const hours = ship.status === "pending" ? null : (ship.decision?.projectHours ?? null)
	return hours === null ? null : { hours, note: ship.decision?.deflationReason ?? "" }
}

/** The seconds a box holds: null when empty, NaN when it isn't a time. */
const typedSeconds = (time: string): number | null => (time.trim() === "" ? null : (parseDuration(time) ?? Number.NaN))

const claimedSecondsOf = ({ breakdown }: ReviewDetail): number =>
	Math.round((breakdown.journalHoursClaimed + (breakdown.hackatimeClaimedHours ?? breakdown.hackatimeHours)) * 3600)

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
 * The whole project's time on a decided ship: what it counted as and why, and – where the viewer may adjust the decision (see `canAdjustHours`) – a new time and account, which re-pay an approval (see `adjustDecidedHours`).
 *
 * Nothing is written until the reviewer saves, as on the per-entry journal: on an approval every write moves the maker's coins. `fromEntries` is a decision deflated per entry that the reviewer has switched to a whole-project time, which the save makes.
 */
export function ProjectTimeDecided({
	detail,
	fromEntries = false,
	lapseLabel,
}: {
	detail: ReviewDetail
	fromEntries?: boolean
	lapseLabel: string
}) {
	const runtime = useReviewRuntime()
	const { confirm, dialog } = useReviewConfirm()
	const { decision } = detail.ship
	const copy = adjustCopy(
		detail.ship.status,
		"time",
		detail.ship.status === "approved" && detail.project.phaseStatus === "in_review",
	)
	// Hours set by hand are what the approval stands at, whatever its entries add up to.
	const entriesHours = decision?.hoursSetByHand ? (decision.hours ?? 0) : detail.breakdown.computedTotal
	const savedSeconds = Math.round((fromEntries ? entriesHours : (decision?.projectHours ?? 0)) * 3600)
	const savedNote = fromEntries ? "" : (decision?.deflationReason ?? "")
	const [time, setTime] = useState(formatDuration(savedSeconds))
	const [note, setNote] = useState(savedNote)
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
	const seconds = typedSeconds(time)
	const changed = fromEntries || !Object.is(seconds, savedSeconds) || note !== savedNote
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
			confirmLabel: copy.confirmLabel,
			message: copy.confirm,
			title: copy.title(`${copy.at} ${formatDuration(seconds)}`),
		})
		// Null on cancel; confirming with no input field gives the empty string.
		if (sure === null) return
		setBusy(true)
		setMessage(null)
		try {
			const outcome = await runtime.adjustHours(detail.ship.id, [], {
				hours: secondsToHours(seconds),
				note: note.trim(),
			})
			setMessage({ error: false, text: copy.done(outcome.approvedHours, outcome.unrecovered) })
			runtime.refresh()
		} catch (err) {
			setMessage({ error: true, text: rpcErrorMessage(err, copy.failed) })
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
					{copy.button}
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

/** Every timelapse in the phase in one grid, each labelled with the entry it belongs to. */
export function ProjectLapses({ entries }: { entries: readonly ReviewEntry[] }) {
	const lapses = entries.flatMap(entry => entry.timelapseUrls.map(url => ({ entry, url })))
	if (lapses.length === 0) return <p className="field__hint">No timelapses linked.</p>
	return (
		<div className="project-lapses">
			{lapses.map(({ entry, url }) => (
				<div className="project-lapses__item" key={`${entry.id}:${url}`}>
					<p className="project-lapses__label">
						<a href={`#review-entry-${entry.id}`}>{entry.title.trim() || entry.date}</a>
						<span className="entry__date">
							{entry.title.trim() ? ` ${entry.date} ·` : ""} {formatDuration(entry.secondsSpent)} reported
						</span>
					</p>
					<EntryLapses urls={[url]} />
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
				actions={<EntryTime entry={entry} />}
				className="entry--compact"
				meta={title ? entry.date : null}
				title={title || entry.date}
				variant="tight"
			>
				<EntryBody entry={entry} />
				<p className="field__hint">{lapses ? `${plural(lapses, "timelapse")} above` : "No timelapse"}</p>
				{entry.reviewerNote ? <p className="field__hint">Note: {entry.reviewerNote}</p> : null}
			</Paper>
		</div>
	)
}
