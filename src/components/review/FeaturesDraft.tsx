"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { draftStamp, VerdictButtons } from "@/components/review/AiDeflation"
import { markReviewCheck, redoReviewCheck } from "@/components/review/api"
import type { CheckView, FeaturesResult } from "@/lib/review-checks/results"
import { technicalFeaturesIn, withTechnicalFeatures } from "@/lib/review-platform/justification"
import { rpcErrorMessage } from "@/lib/rpc/client"

/** Whether what the README promises is in the design, in a line. */
function readmeClaims(claims: FeaturesResult["claims"]): string | null {
	if (claims.length === 0) return null
	const named = (status: FeaturesResult["claims"][number]["status"]): string =>
		claims
			.filter(claim => claim.status === status)
			.map(claim => claim.claim)
			.join(", ")
	const missing = named("missing")
	const firmware = named("hardware_only")
	const unverifiable = named("unverifiable")
	if (!missing && !firmware && !unverifiable) return `All ${claims.length} README features are in the design.`
	return [
		missing && `Not in the design: ${missing}.`,
		firmware && `No firmware yet: ${firmware}.`,
		unverifiable && `Couldn't check: ${unverifiable}.`,
	]
		.filter(Boolean)
		.join(" ")
}

/**
 * Claude's technical features for a design, under the reviewer's own on the T2 form. Fabricate's `FeaturesDraft`.
 *
 * Swapping it in only types it into the justification, as the field above does, so nothing is kept until the admin saves; the reviewer's own line is held here to swap back to until then.
 */
export function FeaturesDraft({
	check,
	justification,
	onChange,
	reviewId,
}: {
	check: CheckView<FeaturesResult>
	justification: string
	onChange(justification: string): void
	reviewId: string
}) {
	const router = useRouter()
	const [before, setBefore] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState("")
	const { result, status, verdict } = check
	const line = result?.line ?? ""
	const typed = technicalFeaturesIn(justification)
	const inUse = line !== "" && typed.trim() === line
	const readme = result ? readmeClaims(result.claims) : null

	function swap(): void {
		if (!inUse) {
			setBefore(typed)
			onChange(withTechnicalFeatures(justification, line))
			return
		}
		if (before === null) return
		onChange(withTechnicalFeatures(justification, before))
		setBefore(null)
	}

	async function run(task: () => Promise<unknown>): Promise<void> {
		setBusy(true)
		setError("")
		try {
			await task()
			router.refresh()
		} catch (err) {
			setError(rpcErrorMessage(err, "Couldn't save that"))
		} finally {
			setBusy(false)
		}
	}

	return (
		<section aria-labelledby="unified-draft" className="unified__draft unified__span-4">
			<div className="unified__label">
				<h3 className="unified__reviewer-head" id="unified-draft">
					Claude&rsquo;s technical features
				</h3>
				<span className="field__hint">{draftStamp(check)}</span>
			</div>
			{line ? <p className="unified__draft-line">{line}</p> : null}
			{status === "pending" ? <p className="field__hint">Claude hasn&rsquo;t read this design yet.</p> : null}
			{status === "failed" ? (
				<p className="field__hint tone-warn">
					Claude couldn&rsquo;t read the design{check.error ? `: ${check.error}` : "."}
				</p>
			) : null}
			{result && !line ? (
				<p className="field__hint">
					{result.skipped === "private"
						? "Claude didn't read the repo: it isn't public."
						: result.skipped === "no_repo"
							? "Claude had no repo to read."
							: "Claude found no features to list."}
				</p>
			) : null}
			{line && result && readme ? (
				<p
					className={result.claims.some(claim => claim.status === "missing") ? "field__hint tone-warn" : "field__hint"}
					title={result.claims
						.map(({ claim, evidence, status: found }) => `${claim}: ${found.replace("_", " ")} (${evidence})`)
						.join("\n")}
				>
					README: {readme}
				</p>
			) : null}
			{line ? (
				<div className="unified__draft-actions">
					<button className="btn btn--ink btn--sm" disabled={inUse && before === null} onClick={swap} type="button">
						{inUse ? (before === null ? "In use" : "Swap back") : "Swap in"}
					</button>
					<span className="unified__draft-rate">
						<span className="field__hint">Good draft?</span>
						<VerdictButtons
							busy={busy}
							onMark={next => void run(() => markReviewCheck(reviewId, "features", next))}
							verdict={verdict?.verdict ?? null}
						/>
					</span>
				</div>
			) : null}
			{status === "failed" ? (
				<div className="unified__draft-actions">
					<button
						className="btn btn--outline btn--sm"
						disabled={busy}
						onClick={() => void run(() => redoReviewCheck(reviewId, "features"))}
						type="button"
					>
						Check again
					</button>
				</div>
			) : null}
			{error ? (
				<p className="field__error" role="alert">
					{error}
				</p>
			) : null}
		</section>
	)
}
