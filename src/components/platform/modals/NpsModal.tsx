"use client"

import { useEffect, useState } from "react"
import { IconX } from "@/components/platform/icons"
import { Modal, ModalTitle } from "@/components/platform/modals/Modal"
import { setNpsNudgeActive } from "@/components/platform/modals/nps-nudge"
import { Button, Field, Panel, TextArea } from "@/components/platform/ui"
import { useNow, useStoredValue, writeStored } from "@/lib/browser-state"
import { cx } from "@/lib/cx"
import { CURRENT_NPS_ROUND, canDismissNpsCard } from "@/lib/nps"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import { NPS_TEXT_MIN_LENGTH } from "@/lib/schemas/nps"

const SCORE_HINT = ["Not at all likely", "", "", "", "", "", "", "", "", "", "Extremely likely"]

const SCORE_QUESTION = "How likely would you be to recommend Half Life or a similar future program to a friend?"

/** Dismissing the corner card is per device and per round, so the next round asks again. */
const NUDGE_DISMISSED_KEY = `nps-texts-dismissed:${CURRENT_NPS_ROUND}`

/**
 * The 0-10 puck row, shared by the blocking score step and the follow-up where the score can be revised. A hint marks the revision, where the score is already saved and so not marked as required.
 */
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
			<legend className="label text-coral-deep">
				{SCORE_QUESTION} {!hint && <span aria-hidden="true">*</span>}
			</legend>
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
 * The NPS flow in two steps, so the dashboard never opens with a wall of fields.
 *
 * The score is the gate: a blocking modal with only the 0-10 picker, and nothing behind it reachable until a score is saved. The text answers are optional: once the score is in, a small card floats in the bottom-right corner, and clicking it opens them in a popup that can be closed. The score can be changed there, defaulted to the one already saved. Twelve hours after the score, the card can be dismissed, which hides it on this device for the round.
 */
export function NpsGate() {
	const [loaded, setLoaded] = useState(false)
	const [skipped, setSkipped] = useState(false)
	const [score, setScore] = useState<number | null>(null)
	const [textsDone, setTextsDone] = useState(false)
	const [scoredAt, setScoredAt] = useState<number | null>(null)
	const [draft, setDraft] = useState<number | null>(null)
	const [savingScore, setSavingScore] = useState(false)
	const [scoreError, setScoreError] = useState<string | null>(null)
	const [textsScore, setTextsScore] = useState<number | null>(null)
	const [doingWell, setDoingWell] = useState("")
	const [improve, setImprove] = useState("")
	const [savingTexts, setSavingTexts] = useState(false)
	const [textsError, setTextsError] = useState<string | null>(null)
	const [textsOpen, setTextsOpen] = useState(false)
	const dismissed = useStoredValue(NUDGE_DISMISSED_KEY) === "1"
	const now = useNow(60_000)

	useEffect(() => {
		let cancelled = false
		void (async () => {
			try {
				const payload = await rpc.me.npsState()
				if (cancelled) return
				// A status that could not be read is not "no score": treating it as one parks the user behind a modal that cannot be dismissed or saved. Skipping the prompt is the failure mode that leaves the dashboard usable.
				if ("skipped" in payload) setSkipped(true)
				if (typeof payload.score === "number") setScore(payload.score)
				if (payload.textsDone) setTextsDone(true)
				if ("scoredAt" in payload && typeof payload.scoredAt === "number") setScoredAt(payload.scoredAt)
			} catch {
				// Unreachable status never blocks, for the reason above.
				if (!cancelled) setSkipped(true)
			} finally {
				if (!cancelled) setLoaded(true)
			}
		})()
		return () => {
			cancelled = true
		}
	}, [])

	const needsScore = loaded && !skipped && score === null
	const showNudge = loaded && !skipped && score !== null && !textsDone && !dismissed
	const dismissible = now !== null && canDismissNpsCard(scoredAt, now.getTime())
	const selectedTextsScore = textsScore ?? score
	const doingWellShort = isTooShort(doingWell)
	const improveShort = isTooShort(improve)
	const hasTexts = isLongEnough(doingWell) || isLongEnough(improve)
	// Any answer that is filled in has to reach the minimum before the follow-up can be sent, since the server refuses a short one.
	const textsReady = hasTexts && !doingWellShort && !improveShort
	const tooShortHint = `At least ${NPS_TEXT_MIN_LENGTH} characters, or clear it.`

	// The prompt owns the screen while it is deciding and while either popup is up, so nothing else opens on top of it. The corner card alone does not.
	const promptActive = !loaded || needsScore || (showNudge && textsOpen)
	useEffect(() => {
		setNpsNudgeActive(promptActive)
		return () => setNpsNudgeActive(false)
	}, [promptActive])

	async function submitScore() {
		if (draft === null || savingScore) return
		setSavingScore(true)
		setScoreError(null)
		try {
			await rpc.me.submitNpsScore({ howLikelyRecommend: draft })
			setScore(draft)
			setScoredAt(Date.now())
		} catch (err) {
			// A refusal carries the server's reason; anything without a code never arrived.
			setScoreError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "Your score was not saved. Try again.")
					: "Could not reach the server. Nothing was saved. Try again.",
			)
		} finally {
			setSavingScore(false)
		}
	}

	async function submitTexts() {
		if (savingTexts || !textsReady) return
		setSavingTexts(true)
		setTextsError(null)
		try {
			await rpc.me.submitNpsTexts({
				...(selectedTextsScore === null ? {} : { howLikelyRecommend: selectedTextsScore }),
				...(doingWell.trim() ? { howDoingWell: doingWell.trim() } : {}),
				...(improve.trim() ? { howImprove: improve.trim() } : {}),
			})
			if (selectedTextsScore !== null) setScore(selectedTextsScore)
			setTextsDone(true)
		} catch (err) {
			setTextsError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "Your feedback was not saved. Try again.")
					: "Could not reach the server. Nothing was saved. Try again.",
			)
		} finally {
			setSavingTexts(false)
		}
	}

	return (
		<>
			{needsScore && (
				<Modal
					accent="var(--color-coral)"
					dismissible={false}
					footer={
						<>
							{scoreError ? (
								<p className="hand mr-auto min-w-0 flex-1 text-[0.78rem] leading-snug text-coral-deep" role="alert">
									{scoreError}
								</p>
							) : (
								<p className="hand mr-auto hidden text-[0.78rem] text-navy-soft sm:block">
									One tap and you&apos;re in.
								</p>
							)}
							<Button disabled={draft === null || savingScore} onClick={() => void submitScore()} variant="solid">
								{savingScore ? "Sending…" : "Send feedback"}
							</Button>
						</>
					}
					onClose={() => {}}
					open
				>
					<ModalTitle sub="Quick check-in before you carry on – just the one question.">
						How is Half Life going?
					</ModalTitle>

					<ScorePicker onChange={setDraft} value={draft} />
				</Modal>
			)}

			{showNudge && !textsOpen && (
				<Panel
					className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom,0px)+5.4rem)] z-[60] w-80 max-w-[calc(100vw-1.5rem)] bg-cream shadow-[0_3px_6px_rgba(28,26,89,.12),0_18px_40px_-16px_rgba(28,26,89,.55)] lg:right-6 lg:bottom-6"
					radius={16}
				>
					<button
						className={cx("block w-full rounded-2xl p-4 text-left", dismissible && "pr-11")}
						onClick={() => setTextsOpen(true)}
						type="button"
					>
						<span className="label block text-coral-deep">Quick follow-up</span>
						<span className="block pt-1 text-[0.9rem] leading-snug font-extrabold text-navy">
							Got 30 seconds to say more?
						</span>
						<span className="hand block pt-1 text-[0.78rem] leading-snug text-navy-soft">
							What&apos;s going well, what could be better – only if you want to.
						</span>
					</button>
					{dismissible && (
						<button
							aria-label="Dismiss the feedback card"
							className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-lg text-navy-soft transition-colors hover:bg-black/5 hover:text-navy"
							onClick={() => writeStored(NUDGE_DISMISSED_KEY, "1")}
							title="Dismiss"
							type="button"
						>
							<IconX className="text-sm" />
						</button>
					)}
				</Panel>
			)}

			{showNudge && textsOpen && (
				<Modal
					accent="var(--color-coral)"
					footer={
						<>
							{textsError ? (
								<p className="hand mr-auto min-w-0 flex-1 text-[0.78rem] leading-snug text-coral-deep" role="alert">
									{textsError}
								</p>
							) : (
								(doingWellShort || improveShort) && (
									<p className="hand mr-auto min-w-0 flex-1 text-[0.78rem] leading-snug text-navy-soft">
										Fix or clear the short answer to send.
									</p>
								)
							)}
							<Button disabled={savingTexts || !textsReady} onClick={() => void submitTexts()} variant="solid">
								{savingTexts ? "Sending…" : "Send feedback"}
							</Button>
						</>
					}
					onClose={() => setTextsOpen(false)}
					open
				>
					<ModalTitle sub="Your score is saved, and both answers are optional. No pressure, you can grill us if you want.">
						Tell us more
					</ModalTitle>

					<div className="grid gap-6">
						<ScorePicker
							hint="You can change the score before sending."
							onChange={setTextsScore}
							value={selectedTextsScore}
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
			)}
		</>
	)
}
