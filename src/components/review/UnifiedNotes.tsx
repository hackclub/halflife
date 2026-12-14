"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { addUnifiedNote, deleteUnifiedNote, resolveUnifiedNote } from "@/components/review/api"
import { FormErrors } from "@/components/review/ui"
import {
	isUnifiedNoteKind,
	UNIFIED_NOTE_KIND_IDS,
	UNIFIED_NOTE_KINDS,
	type UnifiedNote,
	type UnifiedNoteKind,
} from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

/** A note's kind as a tag, in the queue and beside the note. Plain notes have none. */
export function UnifiedNoteTag({ kind }: { kind: UnifiedNoteKind }) {
	if (kind === "note") return null
	return <span className={`tag unified-note-tag unified-note-tag--${kind}`}>{UNIFIED_NOTE_KINDS[kind]}</span>
}

/**
 * T2's notes on this approval: what an admin is waiting for, or what to look at harder, so the queue says so and the next admin to open it knows. Only admins see them; they never reach the maker or Airtable.
 */
export function UnifiedNotes({ notes, reviewId }: { notes: UnifiedNote[]; reviewId: string }) {
	const router = useRouter()
	const [kind, setKind] = useState<UnifiedNoteKind>("waiting")
	const [body, setBody] = useState("")
	const [busy, setBusy] = useState(false)
	const [errors, setErrors] = useState<string[]>([])
	const open = notes.filter(note => !note.resolved)
	const done = notes.filter(note => note.resolved)

	async function run<T>(task: () => Promise<T>, after?: () => void): Promise<void> {
		setErrors([])
		setBusy(true)
		try {
			await task()
			after?.()
			router.refresh()
		} catch (err) {
			setErrors([rpcErrorMessage(err, "Couldn't save this note")])
		} finally {
			setBusy(false)
		}
	}

	function add(): void {
		if (busy || !body.trim()) return
		void run(
			() => addUnifiedNote({ body: body.trim(), kind, reviewId }),
			() => setBody(""),
		)
	}

	const item = (note: UnifiedNote) => (
		<li className={note.resolved ? "unified-notes__item is-done" : "unified-notes__item"} key={note.id}>
			<div className="unified-notes__body">
				<UnifiedNoteTag kind={note.kind} /> {note.body}
			</div>
			<div className="unified-notes__meta">
				{note.authorName} · {note.createdAt}
				{note.resolved ? ` · done by ${note.resolved.by} ${note.resolved.at}` : null}
				{" · "}
				<button
					className="unified__reset"
					disabled={busy}
					onClick={() => void run(() => resolveUnifiedNote(note.id, !note.resolved))}
					type="button"
				>
					{note.resolved ? "reopen" : "done"}
				</button>
				{note.mine ? (
					<>
						{" · "}
						<button
							className="unified__reset"
							disabled={busy}
							onClick={() => void run(() => deleteUnifiedNote(note.id))}
							type="button"
						>
							delete
						</button>
					</>
				) : null}
			</div>
		</li>
	)

	return (
		<section aria-labelledby="unified-notes" className="unified-notes">
			<h2 className="unified__reviewer-head" id="unified-notes">
				T2 notes{open.length > 0 ? ` (${open.length} open)` : ""}
			</h2>
			{open.length > 0 ? <ul className="unified-notes__list">{open.map(item)}</ul> : null}
			{/* Not a <form>: the panel sits inside T2's record form, and forms can't nest. Enter in the text adds the note. */}
			<fieldset className="unified-notes__add">
				<select
					aria-label="Kind of note"
					className="field__input unified-notes__kind"
					disabled={busy}
					onChange={e => {
						if (isUnifiedNoteKind(e.target.value)) setKind(e.target.value)
					}}
					value={kind}
				>
					{UNIFIED_NOTE_KIND_IDS.map(id => (
						<option key={id} value={id}>
							{UNIFIED_NOTE_KINDS[id]}
						</option>
					))}
				</select>
				<input
					aria-label="Note"
					className="field__input unified-notes__text"
					disabled={busy}
					onChange={e => setBody(e.target.value)}
					onKeyDown={e => {
						if (e.key !== "Enter") return
						e.preventDefault()
						add()
					}}
					placeholder={kind === "waiting" ? "What you asked the maker for" : "Note for T2 (admins only)"}
					value={body}
				/>
				<button className="btn btn--outline btn--sm" disabled={busy || !body.trim()} onClick={add} type="button">
					Add note
				</button>
			</fieldset>
			<FormErrors errors={errors} />
			{done.length > 0 ? (
				<details className="unified-notes__done">
					<summary>{done.length} done</summary>
					<ul className="unified-notes__list">{done.map(item)}</ul>
				</details>
			) : null}
		</section>
	)
}
