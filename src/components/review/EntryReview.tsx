"use client"

import { useEffect, useState } from "react"
import { formatDuration, parseDuration } from "@/components/review/format"
import { useAutosave } from "@/components/review/hooks"
import { useReviewRuntime } from "@/components/review/runtime"
import type { ReviewEntry } from "@/lib/review-platform/types"
import { isTruthy } from "@/lib/truthy"

export type EntrySave = "saving" | "error" | null

/**
 * Fabricate's per-entry deflation: "count as" a time in hours and minutes, and a staff-only note, autosaved.
 *
 * Saved through the `review.saveSessionHours` procedure, the same write the console's hours endpoint enforced, so the same rules apply – the phase must be in review, another reviewer's live claim refuses the write, and nobody approves hours on their own work. The route stores hours, so the time is converted on the way out and back.
 */
export function EntryReview({ entry, onSaving }: { entry: ReviewEntry; onSaving(id: string, state: EntrySave): void }) {
	const runtime = useReviewRuntime()
	const [approved, setApproved] = useState(entry.approvedSeconds === null ? "" : formatDuration(entry.approvedSeconds))
	const [note, setNote] = useState(entry.reviewerNote ?? "")
	const approvedSeconds = approved.trim() === "" ? null : parseDuration(approved)
	const badTime = approved.trim() !== "" && approvedSeconds === null
	const approvedValue = badTime ? "invalid" : approvedSeconds === null ? "" : String(approvedSeconds)
	const { change, flush, status } = useAutosave(async (value: { approved: string; note: string }, keepalive) => {
		if (value.approved === "invalid") throw new Error("Use hours and minutes, like 2h 30m or 2.5")
		// An empty box means "count what was claimed" – the console has no way to clear an approval, so it saves the claim itself.
		const seconds = value.approved === "" ? entry.secondsSpent : Number(value.approved)
		await runtime.saveSessionHours(
			{ comments: value.note, hoursApproved: Math.round((seconds / 3600) * 1000) / 1000, id: entry.id },
			keepalive,
		)
		runtime.refresh()
	})
	const reverted =
		!badTime
		&& approvedSeconds === (entry.approvedSeconds === null ? null : Math.round(entry.approvedSeconds / 60) * 60)
		&& note === (entry.reviewerNote ?? "")
	const saving: EntrySave =
		typeof status === "object" && status !== null && !reverted ? "error" : status === "saving" ? "saving" : null

	useEffect(() => {
		onSaving(entry.id, saving)
		return () => onSaving(entry.id, null)
	}, [entry.id, saving, onSaving])

	return (
		<div className="entry-review">
			<div className="form__actions">
				<label className="field__label" htmlFor={`approved-${entry.id}`}>
					Count as
				</label>
				<input
					className="field__input"
					id={`approved-${entry.id}`}
					onBlur={() => {
						if (approvedSeconds !== null) setApproved(formatDuration(approvedSeconds))
						flush()
					}}
					onChange={e => {
						const text = e.target.value
						const seconds = text.trim() === "" ? null : parseDuration(text)
						setApproved(text)
						change({ approved: text.trim() === "" ? "" : seconds === null ? "invalid" : String(seconds), note })
					}}
					placeholder={formatDuration(entry.secondsSpent)}
					style={{ width: "7rem" }}
					title="Hours and minutes, like 2h 30m, or hours, like 2.5"
					value={approved}
				/>
				<span className="field__hint">
					{formatDuration(entry.secondsSpent)} reported
					{entry.timelapseSeconds > 0 ? ` · ${formatDuration(entry.timelapseSeconds)} recorded` : ""}
				</span>
				{approvedSeconds !== null && approvedSeconds > entry.secondsSpent ? (
					<span className="field__hint tone-warn" role="status">
						More than the {formatDuration(entry.secondsSpent)} reported
					</span>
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
			<div className="form__actions">
				<input
					aria-label="Deflation note"
					className="field__input"
					onBlur={() => flush()}
					onChange={e => {
						setNote(e.target.value)
						change({ approved: approvedValue, note: e.target.value })
					}}
					placeholder="Why deflated (staff only, and quoted in the unified justification)"
					style={{ flex: "1 1 14rem" }}
					value={note}
				/>
			</div>
		</div>
	)
}
