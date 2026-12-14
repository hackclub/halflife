"use client"

import Link from "next/link"
import { useState } from "react"
import { useReviewRuntime } from "@/components/review/runtime"
import { FormErrors, Paper, StatusTag } from "@/components/review/ui"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import { formatUsd } from "@/lib/money"
import { fmtHours } from "@/lib/numbers"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

export function DecidedPanel({
	detail,
	errors,
	onErrors,
	onRedecide,
	viewer,
}: {
	detail: ReviewDetail
	errors: string[]
	onErrors(errors: string[]): void
	/** Open the decision form to replace this decision. Nothing changes until the new decision is sent. */
	onRedecide(): void
	viewer: ReviewViewer
}) {
	const runtime = useReviewRuntime()
	const { project, ship } = detail
	const { decision } = ship
	const [busy, setBusy] = useState(false)
	// Un-approve and reopen are the console's two reversals; a return already leaves the phase with the maker, so there is nothing to undo there. The project's own state decides, because only the latest hand-in's decision is the one standing.
	const undo =
		viewer.canOverride && project.phaseStatus === "approved" && ship.status === "approved"
			? "unapprove"
			: viewer.canOverride && project.phaseStatus === "rejected" && ship.status === "rejected"
				? "reopen"
				: null

	const { confirm, dialog: reverseDialog } = useReviewConfirm()

	async function reverse(action: "unapprove" | "reopen"): Promise<void> {
		const reason = await confirm({
			confirmLabel: action === "unapprove" ? "Undo approval" : "Reopen",
			input: { label: "Reason", placeholder: "Say why, in a sentence" },
			message:
				action === "unapprove"
					? "Credit is taken back to what the maker still holds, and the phase goes back to them for changes. The maker sees this."
					: "The phase goes back to the maker for changes. The maker sees this.",
			title: action === "unapprove" ? "Undo this approval?" : "Reopen this rejection?",
			tone: "danger",
		})
		if (!reason) return
		onErrors([])
		setBusy(true)
		try {
			await runtime.overrideDecision(project.id, {
				action,
				phase: ship.kind === "design" ? "DESIGN" : "BUILD",
				reason: reason.trim(),
			})
			runtime.refresh()
		} catch (err) {
			onErrors([rpcErrorMessage(err, "Couldn't undo this decision")])
		} finally {
			setBusy(false)
		}
	}

	return (
		<Paper title="Decision">
			{reverseDialog}
			<FormErrors errors={errors} />
			<dl className="dl">
				<dt>Status</dt>
				<dd>
					<StatusTag status={ship.status} /> {decision ? `on ${decision.reviewedAt} by ${decision.reviewerName}` : ""}
				</dd>
				{ship.kind === "design" && ship.status === "approved" ? (
					<>
						<dt>Award</dt>
						<dd>
							Tier {decision?.tier ?? project.tier ?? "—"}
							{decision?.grantUsd !== null && decision?.grantUsd !== undefined
								? ` · ${formatUsd(decision.grantUsd)} grant`
								: ""}
						</dd>
					</>
				) : null}
				{decision?.hours !== null && decision?.hours !== undefined ? (
					<>
						<dt>Hours</dt>
						<dd>{fmtHours(decision.hours)}</dd>
					</>
				) : null}
				{decision?.deflationReason ? (
					<>
						<dt>Deflation</dt>
						<dd className="typed-text" style={{ whiteSpace: "pre-wrap" }}>
							{decision.deflationReason}
						</dd>
					</>
				) : null}
				<dt>Message</dt>
				<dd className="[white-space:pre-wrap]">{decision?.feedback || "—"}</dd>
				{ship.kind === "design" || decision?.technicalFeatures ? (
					<>
						<dt>Features</dt>
						<dd className="[white-space:pre-wrap]">{decision?.technicalFeatures || "—"}</dd>
					</>
				) : null}
				{decision?.unified && ship.status === "approved" ? (
					<>
						<dt>Unified</dt>
						<dd>
							{decision.unified.sentAt ? `Sent on ${decision.unified.sentAt}` : "Waiting for T2"}
							{viewer.canReviewUnified ? (
								<>
									{" · "}
									<Link href={`/reviews/unified/${decision.unified.reviewId}`}>
										{decision.unified.sentAt ? "Open T2" : "Check at T2"}
									</Link>
								</>
							) : null}
						</dd>
					</>
				) : null}
				{decision?.justification ? (
					<>
						<dt>Justification</dt>
						<dd>
							<details>
								<summary>What the unified database receives</summary>
								<pre className="field__preview">{decision.justification}</pre>
							</details>
						</dd>
					</>
				) : null}
			</dl>
			{undo ? (
				<button
					className="btn btn--outline btn--sm"
					disabled={busy}
					onClick={() => void reverse(undo)}
					style={{ marginTop: "var(--space-1)" }}
					type="button"
				>
					{undo === "unapprove" ? "Undo approval" : "Reopen"}
				</button>
			) : null}
			{ship.canTakeBack && !runtime.offline ? (
				<button
					className="btn btn--outline btn--sm"
					disabled={busy}
					onClick={onRedecide}
					style={{ marginLeft: undo ? "var(--space-1)" : undefined, marginTop: "var(--space-1)" }}
					title="Replace this decision with a new one. Nothing changes until you send it."
					type="button"
				>
					Change decision
				</button>
			) : null}
		</Paper>
	)
}
