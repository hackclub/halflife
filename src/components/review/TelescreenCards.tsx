"use client"

import { Fragment, useState } from "react"
import { sporkAction } from "@/components/review/api"
import { useReviewRuntime } from "@/components/review/runtime"
import { FormErrors, Paper, SafeLink, StatusTag } from "@/components/review/ui"
import type { ReviewRobert, ReviewTelescreen } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

const STATES: { [_: string]: { label: string; status: string } } = Object.freeze({
	awaiting_outcome: { label: "Waiting on our decision", status: "requested" },
	awaiting_review: { label: "Waiting for fraud review", status: "pending" },
	rejected_fraud: { label: "Rejected for fraud", status: "rejected" },
})

const MODES: { [_: string]: string } = Object.freeze({ cad: "STEP model", pcb: "KiCad board" })

function scoreBand(score: number): { label: string; tone: "bad" | "warn" | "ok" } {
	if (score <= 4) return { label: "Fraud", tone: "bad" }
	if (score <= 7) return { label: "Doubtful", tone: "warn" }
	return { label: "Clean", tone: "ok" }
}

/** Robert rejected the project for fraud, or scored it below clean. */
export function robertSuspicious(robert: ReviewRobert | null): boolean {
	const score = robert?.trustScore ?? null
	return robert?.state === "rejected_fraud" || (score !== null && scoreBand(score).tone !== "ok")
}

/** Spork found a near-identical design, and nobody has marked it a false flag. */
export const sporkFlagged = (telescreen: ReviewTelescreen): boolean =>
	(telescreen.matches.length > 0 || telescreen.robertSporkSameRepo) && telescreen.sporkVerdict?.verdict !== "false_flag"

function stateTag(robert: ReviewRobert) {
	if (robert.state === "decided" && robert.outcomeStatus)
		return <StatusTag label={`Decided: ${robert.outcomeStatus}`} status={robert.outcomeStatus} />
	const state = robert.state ? STATES[robert.state] : undefined
	return state ? (
		<StatusTag label={state.label} status={state.status} />
	) : (
		<StatusTag label="Not queued" status="draft" />
	)
}

interface CardAction {
	busy: boolean
	errors: string[]
	post<T>(call: () => Promise<T>): Promise<void>
}

/** POSTs a card's action and reloads the screen's data, keeping the error to show on the card. */
function useCardAction(): CardAction {
	const runtime = useReviewRuntime()
	const [busy, setBusy] = useState(false)
	const [errors, setErrors] = useState<string[]>([])
	async function post<T>(call: () => Promise<T>): Promise<void> {
		setBusy(true)
		setErrors([])
		try {
			await call()
			runtime.refresh()
		} catch (err) {
			setErrors([rpcErrorMessage(err, "Something went wrong.")])
		} finally {
			setBusy(false)
		}
	}
	return { busy, errors, post }
}

/**
 * An old verdict from Robert, Telescreen's fraud review (see lib/telescreen), read-only. Shown only when Robert was suspicious.
 */
export function RobertCard({ robert }: { robert: ReviewRobert | null }) {
	if (!robert || !robertSuspicious(robert)) return null

	const band = robert.trustScore === null ? null : scoreBand(robert.trustScore)
	return (
		<Paper title="Robert flag" variant="flag">
			<dl className="dl">
				<dt>State</dt>
				<dd>{stateTag(robert)}</dd>
				<dt>Trust score</dt>
				<dd>
					{band ? (
						<span className={`tone-${band.tone}`}>
							{robert.trustScore}/10 · {band.label}
						</span>
					) : (
						"Not scored yet"
					)}
				</dd>
				{robert.reviewNote ? (
					<>
						<dt>Reviewer note</dt>
						<dd className="typed-text [white-space:pre-wrap]">{robert.reviewNote}</dd>
					</>
				) : null}
				{robert.reviewerName ? (
					<>
						<dt>Reviewed by</dt>
						<dd>
							{robert.reviewerName}
							{robert.reviewedAt ? ` · ${robert.reviewedAt}` : ""}
						</dd>
					</>
				) : null}
				{robert.reviewFields.map(([key, value]) => (
					<Fragment key={key}>
						<dt>{key}</dt>
						<dd>{typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}</dd>
					</Fragment>
				))}
				{robert.outcomeStatus ? (
					<>
						<dt>Outcome</dt>
						<dd>
							{robert.outcomeStatus}
							{robert.outcomeAt ? ` · ${robert.outcomeAt}` : ""}
							{robert.outcomeReason ? ` · ${robert.outcomeReason}` : ""}
						</dd>
					</>
				) : null}
			</dl>
		</Paper>
	)
}

/**
 * Fabricate's Spork card: a near-identical KiCad board or STEP model in another repo (see lib/telescreen). Shown only when Spork flagged something; reviewers can mark it real or false, or check again.
 */
export function SporkCard({ shipId, telescreen }: { shipId: string; telescreen: ReviewTelescreen }) {
	const runtime = useReviewRuntime()
	const { busy, errors, post } = useCardAction()
	const [queued, setQueued] = useState(false)
	const { matches, sporkVerdict: verdict } = telescreen
	if (matches.length === 0 && !telescreen.robertSporkSameRepo) return null

	return (
		<Paper
			actions={
				runtime.offline ? null : (
					<>
						{(["real", "false_flag"] as const).map(v => (
							<button
								aria-pressed={verdict?.verdict === v}
								className={verdict?.verdict === v ? "btn btn--solid btn--sm" : "btn btn--outline btn--sm"}
								disabled={busy}
								key={v}
								onClick={() =>
									void post(() =>
										sporkAction(shipId, { action: "verdict", verdict: verdict?.verdict === v ? null : v }),
									)
								}
								type="button"
							>
								{v === "real" ? "Real flag" : "False flag"}
							</button>
						))}
						{telescreen.sporkConfigured ? (
							<button
								className="btn btn--ghost btn--sm"
								disabled={busy || queued}
								onClick={() =>
									void post(async () => {
										await sporkAction(shipId, { action: "run" })
										setQueued(true)
									})
								}
								type="button"
							>
								Check again
							</button>
						) : null}
					</>
				)
			}
			meta={
				verdict
					? `Marked ${verdict.verdict === "real" ? "a real flag" : "a false flag"} by ${verdict.by ?? "someone"}${verdict.at ? ` · ${verdict.at}` : ""}`
					: "Near-identical KiCad board or STEP model in another repo."
			}
			title="Spork flag"
			variant="flag"
		>
			{telescreen.robertSporkSameRepo ? (
				<p className="field__hint tone-warn">Another person submitted this exact repo to Robert.</p>
			) : null}
			{matches.length > 0 ? (
				<ul className="notes-list notes-list--bullets">
					{matches.map(m => (
						<li key={m.url ?? m.repo}>
							<SafeLink href={m.url}>{m.repo}</SafeLink>
							{m.mode ? ` · ${MODES[m.mode] ?? m.mode}` : ""}
							{m.containment === null ? "" : ` · ${Math.round(m.containment * 100)}% of this design`}
						</li>
					))}
				</ul>
			) : null}
			{queued ? (
				<p className="field__hint">Spork check queued. A board takes seconds, a big STEP model a few minutes.</p>
			) : null}
			{telescreen.spork?.error ? (
				<p className="field__hint tone-warn">Last check failed: {telescreen.spork.error}</p>
			) : null}
			<FormErrors errors={errors} />
		</Paper>
	)
}

/** The top bar's tags for a Robert fraud rejection and a standing Spork match, as Fabricate's. */
export function TelescreenTags({ telescreen }: { telescreen: ReviewTelescreen }) {
	return (
		<>
			{telescreen.robert?.state === "rejected_fraud" ? (
				<>
					{" "}
					<StatusTag label="Robert: fraud" status="rejected" />
				</>
			) : null}
			{sporkFlagged(telescreen) ? (
				<>
					{" "}
					<StatusTag label="Spork match" status="flagged" />
				</>
			) : null}
		</>
	)
}

/** Both cards, in Fabricate's order. */
export function TelescreenCards({ shipId, telescreen }: { shipId: string; telescreen: ReviewTelescreen }) {
	return (
		<>
			<RobertCard robert={telescreen.robert} />
			<SporkCard shipId={shipId} telescreen={telescreen} />
		</>
	)
}
