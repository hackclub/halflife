"use client"

import { useState } from "react"
import { AiSuggestion } from "@/components/review/AiDeflation"
import { formatDuration, parseDuration, secondsToHours } from "@/components/review/format"
import { HackatimeReview } from "@/components/review/HackatimeReview"
import { JournalEntryView } from "@/components/review/JournalEntryView"
import { useReviewRuntime } from "@/components/review/runtime"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { HackatimeLinkHours } from "@/lib/hours"
import { fmtHours } from "@/lib/numbers"
import type { DeflationResult } from "@/lib/review-checks/results"
import type { ReviewEntry, ReviewStatus } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

interface Edit {
	note: string
	/** What the entry counts as, typed as hours and minutes (see parseDuration). */
	time: string
}

const savedTime = (entry: ReviewEntry): string =>
	entry.approvedSeconds === null ? "" : formatDuration(entry.approvedSeconds)

/** The seconds a box holds: null when empty, NaN when it isn't a time. */
const typedSeconds = (time: string): number | null => (time.trim() === "" ? null : (parseDuration(time) ?? Number.NaN))

const savedLinkTime = (link: HackatimeLinkHours): string =>
	link.approvedSeconds === null ? "" : formatDuration(link.approvedSeconds)

const changed = (entry: ReviewEntry, edit: Edit | undefined): edit is Edit =>
	edit !== undefined
	&& (!Object.is(typedSeconds(edit.time), typedSeconds(savedTime(entry))) || edit.note !== (entry.reviewerNote ?? ""))

const noSaves = (): void => undefined

/** What saving a decided ship's new deflation says and does, by its decision: an applied approval is re-paid, one held for T2 has paid nothing yet and T2 applies the new figure, and a return or rejection only keeps the times. `at` leads the new figure in the title. */
export function adjustCopy(
	status: ReviewStatus,
	what: "hours" | "time",
	held: boolean,
): {
	at: string
	button: string
	confirm: string
	confirmLabel: string
	done(approvedHours: number | null, unrecovered: number): string
	failed: string
	title(change: string): string
} {
	if (status === "approved" && held)
		return {
			at: "to",
			button: `Save new ${what}`,
			confirm: `The approval stays held for T2 and the maker isn't messaged. Nothing has been paid yet: T2 applies the new ${what === "hours" ? "total" : "time"}. A design below its tier's funded hours steps down to the tier and grant they cover. The unified justification is written again from it, replacing any hand edits to it.`,
			confirmLabel: "Save",
			done: hours => `Saved at ${hours === null ? "—" : fmtHours(hours)}. T2 applies it.`,
			failed: `Couldn't change this approval's ${what}`,
			title: change => `Change this approval's ${what} ${change}?`,
		}
	if (status === "approved")
		return {
			at: "at",
			button: `Re-pay at new ${what}`,
			confirm: `The approval stays and the maker isn't messaged. Their coins for it are reconciled to the new ${what === "hours" ? "total" : "time"}, and the unified justification is written again from it, replacing any hand edits to it.`,
			confirmLabel: "Re-pay",
			done: (hours, unrecovered) =>
				`Re-paid at ${hours === null ? "—" : fmtHours(hours)}.${unrecovered > 0 ? ` ${unrecovered} coins were already spent and couldn't be taken back.` : ""}`,
			failed: "Couldn't re-pay this approval",
			title: change => `Re-pay this approval ${change}?`,
		}
	const decision = status === "rejected" ? "rejection" : "return"
	return {
		at: "to",
		button: `Save new ${what}`,
		confirm: `The ${decision} stays and the maker isn't messaged. The next review of this phase starts from these ${what === "hours" ? "hours" : "times"}.`,
		confirmLabel: "Save",
		done: () => "Saved.",
		failed: `Couldn't change this ${decision}'s ${what}`,
		title: change => `Change this ${decision}'s ${what} ${change}?`,
	}
}

/**
 * The journal of a standing decision the viewer may adjust, with each entry's deflation editable and one button that saves the change, re-paying an approval at the new total (see `adjustDecidedHours`).
 *
 * Unlike the pending screen's autosave, nothing is written until the reviewer saves: on an approval every write moves the maker's coins and writes a ledger row they can see, so it happens once, for the whole change. `fromProject` is a decision deflated as a whole project that the reviewer has switched back to its entries, which the save makes.
 */
export function AdjustableJournal({
	approvedHours,
	entries,
	fromProject,
	handSet,
	held,
	links,
	shipId,
	status,
	suggestions,
}: {
	approvedHours: number | null
	entries: readonly ReviewEntry[]
	fromProject: boolean
	/** The approval's total was set by hand rather than counted, which the save replaces. */
	handSet: boolean
	/** An approval held for T2, which has paid nothing yet. */
	held: boolean
	/** The phase's linked Hackatime projects, re-deflated in the same save. */
	links: readonly HackatimeLinkHours[]
	shipId: string
	status: ReviewStatus
	/** Claude's draft for each entry, at T2 only. */
	suggestions?: DeflationResult["entries"]
}) {
	const copy = adjustCopy(status, "hours", held)
	const runtime = useReviewRuntime()
	const { confirm, dialog } = useReviewConfirm()
	const [edits, setEdits] = useState<{ [_: string]: Edit }>({})
	const [linkEdits, setLinkEdits] = useState<{ [_: string]: string }>({})
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)

	const pending = entries.filter(entry => changed(entry, edits[entry.id]))
	const pendingLinks = links.filter(
		link =>
			linkEdits[link.id] !== undefined
			&& !Object.is(typedSeconds(linkEdits[link.id] ?? ""), typedSeconds(savedLinkTime(link))),
	)
	const changes = pending.length + pendingLinks.length
	const changeLabel = fromProject
		? `${copy.at} its entries' total`
		: `with ${changes} ${changes === 1 ? "change" : "changes"}`
	const invalid =
		pending.some(entry => Number.isNaN(typedSeconds(edits[entry.id]?.time ?? "")))
		|| pendingLinks.some(link => Number.isNaN(typedSeconds(linkEdits[link.id] ?? "")))

	async function repay(): Promise<void> {
		const sure = await confirm({
			confirmLabel: copy.confirmLabel,
			message: copy.confirm,
			title: copy.title(changeLabel),
		})
		// Null on cancel; confirming with no input field gives the empty string.
		if (sure === null) return
		setBusy(true)
		setMessage(null)
		try {
			const outcome = await runtime.adjustHours(
				shipId,
				pending.map(entry => {
					const edit = edits[entry.id] ?? { note: "", time: "" }
					// An empty box counts what was claimed, as on the pending screen.
					const seconds = typedSeconds(edit.time) ?? entry.secondsSpent
					return { comments: edit.note, hoursApproved: secondsToHours(seconds), id: entry.id }
				}),
				// Switching back from a whole-project time drops it; otherwise the mode stays.
				fromProject ? null : undefined,
				pendingLinks.map(link => {
					// An empty box counts the computed time again.
					const seconds = typedSeconds(linkEdits[link.id] ?? "") ?? link.claimedSeconds
					return { hoursApproved: secondsToHours(seconds), id: link.id }
				}),
			)
			setEdits({})
			setLinkEdits({})
			setMessage({ error: false, text: copy.done(outcome.approvedHours, outcome.unrecovered) })
			runtime.refresh()
		} catch (err) {
			setMessage({ error: true, text: rpcErrorMessage(err, copy.failed) })
		} finally {
			setBusy(false)
		}
	}

	return (
		<>
			{dialog}
			<div className="form__actions">
				<span className="field__hint">
					{status === "approved"
						? held
							? `Approved at ${approvedHours === null ? "—" : fmtHours(approvedHours)}, held for T2. Change what entries count as, then save; T2 applies the new total.`
							: `Approved at ${approvedHours === null ? "—" : fmtHours(approvedHours)}. Change what entries count as, then re-pay the approval.`
						: "Change what entries count as, then save. The next review of this phase starts from them."}
					{fromProject ? " Saving drops the whole-project time." : ""}
					{handSet
						? " This total was set by hand. Saving counts the entries and Hackatime instead, and a change that only cuts never raises it."
						: ""}
				</span>
				<button
					className="btn btn--sm"
					disabled={busy || invalid || (changes === 0 && !fromProject)}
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
			<HackatimeReview
				editable={false}
				links={links}
				mine={false}
				onSaving={noSaves}
				renderCount={link => {
					const time = linkEdits[link.id] ?? savedLinkTime(link)
					const seconds = typedSeconds(time)
					return (
						<fieldset className="review-lock" disabled={busy}>
							<div className="form__actions">
								<label className="field__label" htmlFor={`adjust-link-${link.id}`}>
									Count as
								</label>
								<input
									className="field__input"
									id={`adjust-link-${link.id}`}
									onBlur={() => {
										if (seconds !== null && !Number.isNaN(seconds))
											setLinkEdits(all => ({ ...all, [link.id]: formatDuration(seconds) }))
									}}
									onChange={e => setLinkEdits(all => ({ ...all, [link.id]: e.target.value }))}
									placeholder={formatDuration(link.claimedSeconds)}
									style={{ width: "7rem" }}
									title="Hours and minutes, like 2h 30m, or hours, like 2.5"
									value={time}
								/>
								<span className="field__hint">
									{formatDuration(link.claimedSeconds)} counted before review
									{pendingLinks.includes(link) ? " · changed" : ""}
								</span>
								{seconds !== null && Number.isNaN(seconds) ? (
									<span className="field__error" role="alert">
										Use hours and minutes, like 2h 30m or 2.5
									</span>
								) : null}
							</div>
						</fieldset>
					)
				}}
			/>
			<div className="timeline">
				{entries.map(entry => {
					const edit = edits[entry.id] ?? { note: entry.reviewerNote ?? "", time: savedTime(entry) }
					const seconds = typedSeconds(edit.time)
					const suggestion = suggestions?.find(draft => draft.id === entry.id)
					const suggested = suggestion ? formatDuration(suggestion.approvedSeconds) : ""
					const set = (next: Partial<Edit>): void => setEdits(all => ({ ...all, [entry.id]: { ...edit, ...next } }))
					return (
						<JournalEntryView
							entry={entry}
							key={entry.id}
							reviewer={
								entry.countsHours ? (
									<fieldset className="review-lock" disabled={busy}>
										<div className="entry-review">
											<div className="form__actions">
												<label className="field__label" htmlFor={`adjust-${entry.id}`}>
													Count as
												</label>
												<input
													className="field__input"
													id={`adjust-${entry.id}`}
													onBlur={() => {
														if (seconds !== null && !Number.isNaN(seconds)) set({ time: formatDuration(seconds) })
													}}
													onChange={e => set({ time: e.target.value })}
													placeholder={formatDuration(entry.secondsSpent)}
													style={{ width: "7rem" }}
													title="Hours and minutes, like 2h 30m, or hours, like 2.5"
													value={edit.time}
												/>
												<span className="field__hint">
													{formatDuration(entry.secondsSpent)} reported
													{changed(entry, edits[entry.id]) ? " · changed" : ""}
												</span>
												{seconds !== null && Number.isNaN(seconds) ? (
													<span className="field__error" role="alert">
														Use hours and minutes, like 2h 30m or 2.5
													</span>
												) : seconds !== null && seconds > entry.secondsSpent ? (
													<span className="field__hint tone-warn" role="status">
														More than the {formatDuration(entry.secondsSpent)} reported
													</span>
												) : null}
											</div>
											<div className="form__actions">
												<input
													aria-label="Deflation note"
													className="field__input"
													onChange={e => set({ note: e.target.value })}
													placeholder="Why deflated (staff only, and quoted in the unified justification)"
													style={{ flex: "1 1 14rem" }}
													value={edit.note}
												/>
											</div>
											{suggestion ? (
												<AiSuggestion
													inUse={seconds === typedSeconds(suggested) && edit.note === suggestion.note}
													onUse={() => set({ note: suggestion.note, time: suggested })}
													suggestion={suggestion}
												/>
											) : null}
										</div>
									</fieldset>
								) : undefined
							}
						/>
					)
				})}
				{entries.length === 0 ? <p className="field__hint">No journal entries for this phase.</p> : null}
			</div>
		</>
	)
}
