"use client"

import { useEffect, useState } from "react"
import { IconX } from "@/components/platform/icons"
import { Modal, ModalTitle } from "@/components/platform/modals/Modal"
import { setNpsNudgeActive } from "@/components/platform/modals/nps-nudge"
import { Button, Field, Panel, TextArea } from "@/components/platform/ui"
import { useStoredValue, writeStored } from "@/lib/browser-state"
import { cx } from "@/lib/cx"
import { CURRENT_NPS_ROUND } from "@/lib/nps"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import { NPS_TEXT_MIN_LENGTH } from "@/lib/schemas/nps"

const SCORE_HINT = ["Not at all likely", "", "", "", "", "", "", "", "", "", "Extremely likely"]

const SCORE_QUESTION = "How likely would you be to recommend Half Life or a similar future program to a friend?"

/** Set once the card is dismissed or the form is sent. Per device and per round, so the next round asks again. */
const CARD_HIDDEN_KEY = `nps-texts-dismissed:${CURRENT_NPS_ROUND}`

/** The 0-10 puck row. */
function ScorePicker({
	hint,
	onChange,
	value,
}: {
	hint?: string
	onChange(score: number): void
	value: number | null
}) {
	return (
		<fieldset>
			<legend className="label text-coral-deep">{SCORE_QUESTION}</legend>
			{hint && <p className="hand mt-1.5 text-[0.8rem] leading-snug text-navy-soft">{hint}</p>}
			<div aria-label={SCORE_QUESTION} className="mt-2.5 flex flex-wrap gap-1.5 sm:justify-between" role="radiogroup">
				{Array.from({ length: 11 }, (_, n) => (
					// biome-ignore lint/a11y/useSemanticElements: a score option drawn as a puck; a real input would replace the button.
					<button
						aria-checked={value === n}
						aria-label={SCORE_HINT[n] ? `${n} – ${SCORE_HINT[n]}` : String(n)}
						className={cx(
							"grid size-10 place-items-center rounded-xl border-2 text-[0.95rem] font-extrabold tabular-nums transition-colors",
							value === n
								? "border-coral-deep bg-coral-deep text-white"
								: "border-field bg-black/2 text-navy hover:border-navy-soft",
						)}
						key={n}
						onClick={() => onChange(n)}
						role="radio"
						type="button"
					>
						{n}
					</button>
				))}
			</div>
			<div aria-hidden="true" className="mt-1.5 flex justify-between text-[0.72rem] text-navy-soft">
				<span>Not at all likely</span>
				<span>Extremely likely</span>
			</div>
		</fieldset>
	)
}

/** A text answer with something in it, but fewer characters than the minimum once trimmed. A blank one is not too short: it is simply not given. */
const isTooShort = (text: string) => text.trim().length > 0 && text.trim().length < NPS_TEXT_MIN_LENGTH

const isLongEnough = (text: string) => text.trim().length >= NPS_TEXT_MIN_LENGTH

/**
 * The NPS form, offered and never forced: a score people have to give to reach their dashboard says nothing about what they think.
 *
 * A small card floats in the bottom-right corner, and only clicking it opens the form. The score and both texts are optional, and any one of them can be sent. The card can be dismissed at any time, and sending or dismissing hides it on this device for the round.
 */
export function NpsPrompt() {
	const [ready, setReady] = useState<"asking" | "checking" | "done">("checking")
	const [savedScore, setSavedScore] = useState<number | null>(null)
	const [pickedScore, setPickedScore] = useState<number | null>(null)
	const [doingWell, setDoingWell] = useState("")
	const [improve, setImprove] = useState("")
	const [open, setOpen] = useState(false)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const hidden = useStoredValue(CARD_HIDDEN_KEY) === "1"

	useEffect(() => {
		let cancelled = false
		void (async () => {
			try {
				const payload = await rpc.me.npsState()
				if (cancelled) return
				setSavedScore(payload.score)
				setReady("skipped" in payload || payload.textsDone ? "done" : "asking")
			} catch {
				// With no answer from the server, a form would likely not save either.
				if (!cancelled) setReady("done")
			}
		})()
		return () => {
			cancelled = true
		}
	}, [])

	const offered = ready === "asking" && !hidden
	const doingWellShort = isTooShort(doingWell)
	const improveShort = isTooShort(improve)
	const answered = pickedScore !== null || isLongEnough(doingWell) || isLongEnough(improve)
	// A text that is filled in has to reach the minimum before anything can be sent, since the server refuses a short one.
	const sendable = answered && !doingWellShort && !improveShort
	const tooShortHint = `At least ${NPS_TEXT_MIN_LENGTH} characters, or clear it.`

	// The prompt owns the screen while it is deciding and while the form is up, so nothing else opens on top of it. The corner card alone does not.
	const promptActive = ready === "checking" || (offered && open)
	useEffect(() => {
		setNpsNudgeActive(promptActive)
		return () => setNpsNudgeActive(false)
	}, [promptActive])

	async function submit(): Promise<void> {
		if (saving || !sendable) return
		setSaving(true)
		setError(null)
		try {
			await rpc.me.submitNps({
				// Only a score chosen here is sent, so an earlier one is never counted as given again.
				...(pickedScore === null ? {} : { howLikelyRecommend: pickedScore }),
				...(doingWell.trim() ? { howDoingWell: doingWell.trim() } : {}),
				...(improve.trim() ? { howImprove: improve.trim() } : {}),
			})
			setReady("done")
			writeStored(CARD_HIDDEN_KEY, "1")
		} catch (err) {
			// A refusal carries the server's reason; anything without a code never arrived.
			setError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "Your feedback was not saved. Try again.")
					: "Could not reach the server. Nothing was saved. Try again.",
			)
		} finally {
			setSaving(false)
		}
	}

	if (!offered) return null

	if (!open)
		return (
			<Panel
				className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom,0px)+5.4rem)] z-[60] w-80 max-w-[calc(100vw-1.5rem)] bg-cream shadow-[0_3px_6px_rgba(28,26,89,.12),0_18px_40px_-16px_rgba(28,26,89,.55)] lg:right-6 lg:bottom-6"
				radius={16}
			>
				<button className="block w-full rounded-2xl p-4 pr-11 text-left" onClick={() => setOpen(true)} type="button">
					<span className="label block text-coral-deep">Quick check-in</span>
					<span className="block pt-1 text-[0.9rem] leading-snug font-extrabold text-navy">
						How is Half Life going?
					</span>
					<span className="hand block pt-1 text-[0.78rem] leading-snug text-navy-soft">
						Got 30 seconds to tell us? Only if you want to.
					</span>
				</button>
				<button
					aria-label="Dismiss the feedback card"
					className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-lg text-navy-soft transition-colors hover:bg-black/5 hover:text-navy"
					onClick={() => writeStored(CARD_HIDDEN_KEY, "1")}
					title="Dismiss"
					type="button"
				>
					<IconX className="text-sm" />
				</button>
			</Panel>
		)

	return (
		<Modal
			accent="var(--color-coral)"
			footer={
				<>
					{error ? (
						<p className="hand mr-auto min-w-0 flex-1 text-[0.78rem] leading-snug text-coral-deep" role="alert">
							{error}
						</p>
					) : (
						(doingWellShort || improveShort) && (
							<p className="hand mr-auto min-w-0 flex-1 text-[0.78rem] leading-snug text-navy-soft">
								Fix or clear the short answer to send.
							</p>
						)
					)}
					<Button disabled={saving || !sendable} onClick={() => void submit()} variant="solid">
						{saving ? "Sending…" : "Send feedback"}
					</Button>
				</>
			}
			onClose={() => setOpen(false)}
			open
		>
			<ModalTitle sub="Answer as much or as little as you like. No pressure, you can grill us if you want.">
				How is Half Life going?
			</ModalTitle>

			<div className="grid gap-6">
				<ScorePicker
					hint={savedScore === null ? undefined : "This is the score you gave before. Pick a number to change it."}
					onChange={setPickedScore}
					value={pickedScore ?? savedScore}
				/>

				<div className="grid gap-5">
					<Field
						hint={doingWellShort ? tooShortHint : "Anything that is working for you."}
						id="nps-doing-well"
						label="What is going well?"
					>
						<TextArea
							id="nps-doing-well"
							maxLength={2000}
							onChange={e => setDoingWell(e.target.value)}
							placeholder="The trail, the reels, the guides…"
							rows={3}
							value={doingWell}
						/>
					</Field>

					<Field
						hint={improveShort ? tooShortHint : "Anything we can do? (we know review is slow!)"}
						id="nps-improve"
						label="What could be better?"
					>
						<TextArea
							id="nps-improve"
							maxLength={2000}
							onChange={e => setImprove(e.target.value)}
							placeholder="Be honest – this is what it's for."
							rows={3}
							value={improve}
						/>
					</Field>
				</div>
			</div>
		</Modal>
	)
}
