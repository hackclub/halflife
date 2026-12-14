"use client"

import { type ReactNode, useEffect, useState } from "react"
import { saveHackatimeHours } from "@/components/review/api"
import type { EntrySave } from "@/components/review/EntryReview"
import { formatDuration, parseDuration, secondsToHours } from "@/components/review/format"
import { useAutosave } from "@/components/review/hooks"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper, StatusTag } from "@/components/review/ui"
import type { HackatimeLinkHours } from "@/lib/hours"
import { isTruthy } from "@/lib/truthy"

/**
 * Each linked Hackatime project, above the journal: Hackatime time is added on top of the entries, so it is shown where they are cut, and can be cut the same way.
 *
 * A link has no note of its own: the decision panel's hours justification is required once one is cut, and says why.
 */
export function HackatimeReview({
	editable,
	links,
	mine,
	onSaving,
	renderCount,
}: {
	editable: boolean
	links: readonly HackatimeLinkHours[]
	mine: boolean
	onSaving(id: string, state: EntrySave): void
	/** On a standing approval, the re-pay journal's own count box in place of the autosaving one. */
	renderCount?(link: HackatimeLinkHours): ReactNode
}) {
	if (links.length === 0) return null
	return (
		<div className="timeline">
			{links.map(link => (
				<Paper
					actions={
						<span className="entry__time">
							{formatDuration(link.claimedSeconds)}
							{link.approvedSeconds !== null && link.approvedSeconds !== link.claimedSeconds ? (
								<span className="entry__date"> → {formatDuration(link.approvedSeconds)} counted</span>
							) : null}
						</span>
					}
					key={link.id}
					meta={<StatusTag label="Added to the journal's time" status="tracked" />}
					title={`Hackatime · ${link.project}`}
				>
					<p className="field__hint">
						{formatDuration(link.trackedSeconds)} tracked in the phase&rsquo;s week
						{link.overlapSeconds > 0 ? `, less ${formatDuration(link.overlapSeconds)} a timelapse already covers` : ""}
						{link.pairOverlapSeconds > 0
							? `, less ${formatDuration(link.pairOverlapSeconds)} the design phase already counts`
							: ""}
						.{" "}
						{link.overlapChecked
							? null
							: "No timelapse is filed under this Hackatime project, so nothing was taken off for time the journal also claims. "}
						{link.pairChecked
							? null
							: "The stretch the design phase also counts could not be measured apart, so nothing was taken off for it. "}
						Check it against the journal: a coding entry claimed by hand is often the same time.
					</p>
					{renderCount ? (
						renderCount(link)
					) : editable ? (
						<fieldset className="review-lock" disabled={!mine}>
							<HackatimeCount link={link} onSaving={onSaving} />
						</fieldset>
					) : null}
				</Paper>
			))}
		</div>
	)
}

/** "Count as" for one link, autosaved like an entry's. */
function HackatimeCount({
	link,
	onSaving,
}: {
	link: HackatimeLinkHours
	onSaving(id: string, state: EntrySave): void
}) {
	const runtime = useReviewRuntime()
	const [approved, setApproved] = useState(link.approvedSeconds === null ? "" : formatDuration(link.approvedSeconds))
	const approvedSeconds = approved.trim() === "" ? null : parseDuration(approved)
	const badTime = approved.trim() !== "" && approvedSeconds === null
	const { change, flush, status } = useAutosave(async (value: string, keepalive) => {
		if (value === "invalid") throw new Error("Use hours and minutes, like 2h 30m or 2.5")
		// An empty box counts what Hackatime tracks, as an entry's counts its claim.
		const seconds = value === "" ? link.claimedSeconds : Number(value)
		await saveHackatimeHours({ hoursApproved: secondsToHours(seconds), id: link.id }, keepalive)
		runtime.refresh()
	})
	const reverted =
		!badTime && approvedSeconds === (link.approvedSeconds === null ? null : Math.round(link.approvedSeconds / 60) * 60)
	const saving: EntrySave =
		typeof status === "object" && status !== null && !reverted ? "error" : status === "saving" ? "saving" : null

	useEffect(() => {
		onSaving(link.id, saving)
		return () => onSaving(link.id, null)
	}, [link.id, saving, onSaving])

	return (
		<div className="entry-review">
			<div className="form__actions">
				<label className="field__label" htmlFor={`approved-${link.id}`}>
					Count as
				</label>
				<input
					className="field__input"
					id={`approved-${link.id}`}
					onBlur={() => {
						if (approvedSeconds !== null) setApproved(formatDuration(approvedSeconds))
						flush()
					}}
					onChange={e => {
						const text = e.target.value
						const seconds = text.trim() === "" ? null : parseDuration(text)
						setApproved(text)
						change(text.trim() === "" ? "" : seconds === null ? "invalid" : String(seconds))
					}}
					placeholder={formatDuration(link.claimedSeconds)}
					style={{ width: "7rem" }}
					title="Hours and minutes, like 2h 30m, or hours, like 2.5"
					value={approved}
				/>
				{approvedSeconds !== null && approvedSeconds < link.claimedSeconds ? (
					<span className="field__hint">Say why in the decision&rsquo;s hours justification.</span>
				) : null}
				{isTruthy(status) && typeof status === "object" ? (
					<span className="field__error" role="alert">
						{status.error}
					</span>
				) : (
					<span aria-live="polite" className="field__hint">
						{status === "saving" ? "Saving…" : status === "saved" ? "Saved" : ""}
					</span>
				)}
			</div>
		</div>
	)
}
