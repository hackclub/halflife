import { EntryReview, type EntrySave } from "@/components/review/EntryReview"
import { JournalEntryView } from "@/components/review/JournalEntryView"
import type { ReviewEntry } from "@/lib/review-platform/types"

/** The journal as a pending ship shows it, each entry's deflation autosaved while the viewer holds the claim. */
export function PendingJournal({
	editable,
	entries,
	mine,
	onSaving,
}: {
	editable: boolean
	entries: readonly ReviewEntry[]
	mine: boolean
	onSaving(id: string, state: EntrySave): void
}) {
	return (
		<div className="timeline">
			{entries.map(entry => (
				<JournalEntryView
					entry={entry}
					key={entry.id}
					reviewer={
						editable && entry.countsHours ? (
							<fieldset className="review-lock" disabled={!mine}>
								<EntryReview entry={entry} onSaving={onSaving} />
							</fieldset>
						) : undefined
					}
				/>
			))}
			{entries.length === 0 ? <p className="field__hint">No journal entries for this phase.</p> : null}
		</div>
	)
}
