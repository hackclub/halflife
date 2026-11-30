"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button } from "@/components/platform/ui"
import { ignoredBody, readErrorMessage, readJson } from "@/lib/api-error"

/** Ask a reviewer to read a decision again. Changes no state. */
export function DisputeForm({
	projectId,
	phase,
	onClose,
}: {
	projectId: string
	phase: "DESIGN" | "BUILD"
	onClose(): void
}) {
	const router = useRouter()
	const [note, setNote] = useState("")
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function submit() {
		if (saving) return
		if (note.trim().length < 10) return setError("Tell us what looks wrong. A sentence is enough.")
		setSaving(true)
		setError(null)
		try {
			await readJson(
				await fetch(`/api/projects/${projectId}/dispute`, {
					body: JSON.stringify({ note: note.trim(), phase }),
					headers: { "content-type": "application/json" },
					method: "POST",
				}),
				ignoredBody,
				"That did not send",
			)
			router.refresh()
			onClose()
		} catch (err) {
			setError(
				readErrorMessage(
					err,
					"The server's answer was not in the expected shape. Try again.",
					"Could not reach the server. Try again.",
				),
			)
		} finally {
			setSaving(false)
		}
	}

	return (
		<div className="grid gap-2.5 rounded-xl border-2 border-line bg-cream/60 p-3.5">
			<p className="rounded-lg bg-gold-pale/70 px-3 py-2 text-[0.82rem] leading-snug text-navy-soft">
				Use this only if something is wrong with the previous review: if it judged older work, misread what you
				submitted, or applied a rule that does not fit. It is not for asking to be approved, or for saying what you
				changed: if you have made the changes and can submit again, resubmit instead.
			</p>
			<label className="label text-violet-deep" htmlFor={`dispute-${phase}`}>
				What is wrong with the review?{" "}
				<span className="hand font-normal normal-case text-navy-soft">(a sentence is enough, 10+ characters)</span>
			</label>
			<textarea
				className="block w-full rounded-xl border-2 border-field bg-white px-3.5 py-2.5 text-[0.9rem] text-navy outline-none placeholder:text-navy-faint transition-colors hover:border-navy-soft focus:border-violet"
				id={`dispute-${phase}`}
				maxLength={2000}
				onChange={e => {
					setNote(e.target.value)
					if (error) setError(null)
				}}
				placeholder="The review says the case is missing, but it is in the photos from 2:10."
				rows={3}
				value={note}
			/>
			{error && (
				<p className="text-[0.82rem] font-semibold text-coral-deep" role="alert">
					{error}
				</p>
			)}
			{/* The count sits on the buttons' row, pushed to the right; once the row is too narrow for both it wraps to a line of its own, still on the right. */}
			<div className="flex flex-wrap items-center gap-2">
				<Button disabled={saving} onClick={() => void submit()} size="sm" variant="solid">
					{saving ? "Sending…" : "Ask for a second look"}
				</Button>
				<Button disabled={saving} onClick={onClose} size="sm" variant="ghost">
					Cancel
				</Button>
				<p aria-live="polite" className="hand ml-auto text-[0.76rem] text-navy-soft tabular-nums">
					{note.trim().length}/10 minimum
				</p>
			</div>
			<p className="hand text-[0.8rem] text-navy-soft">
				a dispute does not approve the phase or count as a submission. It only asks a reviewer to read the review again.
			</p>
		</div>
	)
}
