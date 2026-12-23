"use client"

import { useState } from "react"
import { applyAiDeflation, markReviewCheck, redoReviewCheck, restoreDeflation } from "@/components/review/api"
import { formatDuration } from "@/components/review/format"
import { useReviewRuntime } from "@/components/review/runtime"
import { Paper, StatusTag } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import type { CheckVerdict, CheckView, DeflationResult, DeflationView } from "@/lib/review-checks/results"
import type { ReviewEntry } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

const FLAGS: { [_ in DeflationResult["flags"][number]["kind"]]: string } = Object.freeze({
	under_reported: "Under-reported",
	undocumented_work: "Undocumented work",
})

/** The T2 page's deflation draft, which only that page hands to the Journal tab. */
export interface AiDeflation {
	check: DeflationView
	reviewId: string
}

/** Who marked a draft good or bad, else when it was drafted. */
export const draftStamp = ({ checkedAt, verdict }: CheckView<unknown>): string =>
	verdict ? `Marked ${verdict.verdict} by ${verdict.by} · ${verdict.at}` : checkedAt ? `Drafted ${checkedAt}` : ""

/** Good and Bad, for rating a draft. Pressing the one that is set clears it. */
export function VerdictButtons({
	busy,
	onMark,
	verdict,
}: {
	busy: boolean
	onMark(verdict: CheckVerdict | null): void
	verdict: CheckVerdict | null
}) {
	return (["good", "bad"] as const).map(choice => (
		<button
			aria-pressed={verdict === choice}
			className={verdict === choice ? "btn btn--solid btn--sm" : "btn btn--outline btn--sm"}
			disabled={busy}
			key={choice}
			onClick={() => onMark(verdict === choice ? null : choice)}
			type="button"
		>
			{choice === "good" ? "Good" : "Bad"}
		</button>
	))
}

/** Claude's deflation of the whole journal, for an admin to swap in for the reviewer's and back. Fabricate's `AiDeflationPanel`. */
export function AiDeflationPanel({
	ai: { check, reviewId },
	canApply,
	entries,
	wholeProject,
}: {
	ai: AiDeflation
	canApply: boolean
	entries: readonly ReviewEntry[]
	/** The reviewer deflated the project as a whole, which swapping in the draft clears. */
	wholeProject: boolean
}) {
	const runtime = useReviewRuntime()
	const { confirm, dialog } = useReviewConfirm()
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState("")
	const { applied, recordingsLeft, result, status, verdict } = check
	// Nothing more is drafted once T2 has sent the approval on.
	if (status === "pending" && !canApply) return null

	async function run(task: () => Promise<unknown>): Promise<void> {
		setBusy(true)
		setError("")
		try {
			await task()
			runtime.refresh()
		} catch (err) {
			setError(rpcErrorMessage(err, "Couldn't change the deflation"))
		} finally {
			setBusy(false)
		}
	}

	async function swapIn(): Promise<void> {
		const sure = await confirm({
			confirmLabel: "Swap in",
			message:
				"It replaces the deflation of every entry, clears a whole-project deflation, and writes the unified justification again. The maker isn't messaged. You can restore the reviewer's deflation afterwards.",
			title: "Swap in the AI deflation?",
		})
		if (sure !== null) await run(() => applyAiDeflation(reviewId))
	}

	const claimed = result?.entries.reduce((sum, entry) => sum + entry.claimedSeconds, 0) ?? 0
	const approved = result?.entries.reduce((sum, entry) => sum + entry.approvedSeconds, 0) ?? 0
	const counted = entries.reduce(
		(sum, entry) => sum + (entry.countsHours ? (entry.approvedSeconds ?? entry.secondsSpent) : 0),
		0,
	)
	const capCut = result ? result.caps.researchCutSeconds + result.caps.artCutSeconds : 0
	const recordings = result?.recordings.total ?? 0
	const titles = new Map(entries.map(entry => [entry.id, entry.title]))

	return (
		<Paper
			actions={
				result ? (
					<VerdictButtons
						busy={busy}
						onMark={next => void run(() => markReviewCheck(reviewId, "deflation", next))}
						verdict={verdict?.verdict ?? null}
					/>
				) : null
			}
			meta={draftStamp(check)}
			title="AI deflation"
			variant="tight"
		>
			{dialog}
			{status === "pending" ? (
				<p className="field__hint">
					{recordingsLeft > 0
						? `Claude has ${recordingsLeft} Lapse ${recordingsLeft === 1 ? "recording" : "recordings"} left to watch in full before drafting.`
						: "Claude hasn't drafted a deflation yet."}
				</p>
			) : null}
			{status === "failed" ? (
				<p className="field__hint tone-warn">
					Claude couldn&rsquo;t draft the deflation{check.error ? `: ${check.error}` : "."}{" "}
					<button
						className="unified__reset"
						disabled={busy}
						onClick={() => void run(() => redoReviewCheck(reviewId, "deflation"))}
						type="button"
					>
						Draft again
					</button>
				</p>
			) : null}
			{result ? (
				<>
					<p>
						<strong>{formatDuration(approved)}</strong> of {formatDuration(claimed)} reported
						{approved < claimed ? ` · ${formatDuration(claimed - approved)} deflated` : " · nothing deflated"}
					</p>
					<p className="field__hint">
						{wholeProject ? "Entries count" : "Now"} {formatDuration(counted)}
						{wholeProject ? " without the whole-project deflation" : " counted"}
						{recordings > 0
							? ` · watched ${result.recordings.watched} of ${recordings} Lapse ${recordings === 1 ? "recording" : "recordings"} in full`
							: ""}
					</p>
					{result.summary ? <p>{result.summary}</p> : null}
					{capCut > 0 ? (
						<p className="field__hint">
							{formatDuration(capCut)} of research or art over the 30% project cap is included.
						</p>
					) : null}
					{result.flags.length > 0 ? (
						<ul className="notes-list">
							{result.flags.map((flag, n) => {
								const title = flag.entryId ? titles.get(flag.entryId) : undefined
								return (
									<li key={n}>
										<StatusTag label={FLAGS[flag.kind]} status="pending" />{" "}
										{title ? <span className="field__hint">{title}: </span> : null}
										{flag.note}
									</li>
								)
							})}
						</ul>
					) : null}
					{canApply ? (
						<div className="form__actions">
							{applied ? (
								<>
									<span className="field__hint">
										Swapped in by {applied.by} · {applied.at}
									</span>
									<button
										className="btn btn--outline btn--sm"
										disabled={busy}
										onClick={() => void run(() => restoreDeflation(reviewId))}
										type="button"
									>
										Restore the reviewer&rsquo;s deflation
									</button>
								</>
							) : (
								<button className="btn btn--ink btn--sm" disabled={busy} onClick={() => void swapIn()} type="button">
									{wholeProject ? "Switch to per-entry AI deflation" : "Use AI deflation for every entry"}
								</button>
							)}
						</div>
					) : null}
				</>
			) : null}
			{error ? (
				<p className="field__error" role="alert">
					{error}
				</p>
			) : null}
		</Paper>
	)
}

/** One entry's share of the draft, under its own deflation, with a button that types it in. */
export function AiSuggestion({
	inUse,
	onUse,
	suggestion: { approvedSeconds, claimedSeconds, note },
}: {
	inUse: boolean
	onUse(): void
	suggestion: DeflationResult["entries"][number]
}) {
	const deflated = approvedSeconds < claimedSeconds
	return (
		<div className="entry-review__ai">
			<span className="field__hint">
				<strong>AI:</strong>{" "}
				{deflated
					? `${formatDuration(claimedSeconds)} → ${formatDuration(approvedSeconds)}${note ? ` · ${note}` : ""}`
					: "no deflation"}
			</span>
			{deflated ? (
				<button className="btn btn--outline btn--sm" disabled={inUse} onClick={onUse} type="button">
					{inUse ? "Using AI" : "Use AI"}
				</button>
			) : null}
		</div>
	)
}
