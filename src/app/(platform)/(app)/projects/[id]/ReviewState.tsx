"use client"

import { DisputeThread } from "@/components/disputes/DisputeThread"
import { textWithImages } from "@/components/platform/Markdown"
import { Button, Chip, Panel } from "@/components/platform/ui"
import { cx } from "@/lib/cx"
import { FUNDING_STATE_TEXT, fundingChipTone } from "@/lib/funding-state"
import { formatUsd } from "@/lib/money"
import { fmtDate, fmtHours } from "@/lib/projects"
import type { ProjectPageData } from "@/lib/queries/project-page"
import { queueLabel, REVIEW_STATUS_DOT, REVIEW_STATUS_TEXT, reviewChipTone, waitingLabel } from "@/lib/review-state"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import { useStoreUi } from "@/lib/store"

/** Where each phase stands with review, above the repo checks. */
export function PhaseHours({ phase }: { phase: ProjectPageData["phases"][number] }) {
	// The gap between what was claimed and what stands is the reviewer deflation, said outright rather than left for the reviewer's note to mention. A frozen total covers entry cuts and any final override together; while undecided only the entry cuts exist so far.
	const deflated = phase.approvedHours === null ? 0 : phase.claimedHours - phase.approvedHours
	if (phase.approvedHours !== null && deflated > 0.005)
		return (
			<p className="hand text-[0.84rem] leading-snug text-navy-soft tabular-nums">
				Claimed {fmtHours(phase.claimedHours)} · approved {fmtHours(phase.approvedHours)}{" "}
				<span className="font-semibold text-coral-deep">(deflated by {fmtHours(deflated)})</span>
			</p>
		)
	if (phase.approvedHours !== null)
		return (
			<p className="hand text-[0.84rem] leading-snug text-navy-soft tabular-nums">
				{fmtHours(phase.approvedHours)} approved
			</p>
		)
	if (phase.entryDeflatedHours > 0.005)
		return (
			<p className="hand text-[0.84rem] leading-snug text-navy-soft tabular-nums">
				Claimed {fmtHours(phase.claimedHours)} · reviewer adjusted entries by{" "}
				<span className="font-semibold text-coral-deep">{fmtHours(phase.entryDeflatedHours)}</span> so far (counts as{" "}
				{fmtHours(phase.claimedHours - phase.entryDeflatedHours)} for now)
			</p>
		)
	return null
}

/**
 * How many of a phase's 3 submissions are used, said in words and drawn as pips.
 *
 * The words carry the fact; the pips are a second look for anyone scanning. Filled means used, so the row reads left to right as the 3 chances go.
 */
export function SubmissionMeter({ limit, used }: { limit: number; used: number }) {
	const exhausted = used >= limit
	return (
		<span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
			<span aria-hidden="true" className="inline-flex items-center gap-1.5">
				{Array.from({ length: limit }, (_, index) => (
					<span
						className={cx(
							"size-3.5 rounded-full border-2",
							index < used ? "border-teal bg-teal" : "border-line-strong bg-transparent",
						)}
						key={index}
					/>
				))}
			</span>
			<span className={cx("text-[0.92rem] font-extrabold tabular-nums", exhausted ? "text-coral-deep" : "text-navy")}>
				{used} of {limit}
			</span>
		</span>
	)
}

/**
 * Every phase's submission budget, in one place above the review record.
 *
 * Kept separate from the phase list rather than repeated under each, because the numbers are the same rule for both and reading it twice makes it look like two different limits. It is the first thing in the Review section, so a maker never has to open a submit sheet to find out where they stand.
 */
export function SubmissionBudgetPanel({ phases }: { phases: ProjectPageData["phases"] }) {
	// A decided phase has nothing left to spend its budget on, and an approved one reading "3 of 3" would look like a problem rather than a fact. Rejected phases are reopened by staff before they can be submitted again, so only the live ones appear.
	const live = phases.filter(phase => phase.status !== "approved" && phase.status !== "rejected")
	if (live.length === 0) return null
	return (
		<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
				<h3 className="text-[0.95rem] font-extrabold text-navy">Submissions</h3>
				<p className="hand text-[0.84rem] text-navy-soft">3 per phase, including the first</p>
			</div>
			<ul className="mt-4 grid gap-3.5">
				{live.map(phase => (
					<li
						className="grid gap-1.5 border-t border-dashed border-line pt-3.5 first:border-0 first:pt-0"
						key={phase.phase}
					>
						<span className="text-[0.95rem] font-extrabold text-navy">
							{phase.phase === "DESIGN" ? "Design" : "Build"}
						</span>
						<SubmissionMeter limit={phase.submissionLimit} used={phase.submissionsUsed} />
					</li>
				))}
			</ul>
			<p className="mt-4 border-t border-dashed border-line pt-3 text-[0.86rem] leading-snug text-navy-soft">
				<span className="font-semibold text-navy">3 is the limit for each phase.</span> Once a phase reaches its 3rd
				submission, it can&apos;t be reviewed again.
			</p>
		</Panel>
	)
}

/**
 * Where a hand-in still waiting sits: handed in when, how long it has been there, and how many projects are queued – or the approval already made, held for the final check.
 *
 * Null when the phase is not waiting on a review. Decided phases already carry their decided date in the header row.
 */
function waitingLine(phase: ProjectPageData["phases"][number]): string | null {
	if (phase.status !== "in_review" || phase.submittedAt === null) return null
	const handedIn = `Handed in ${fmtDate(phase.submittedAt)}`
	if (phase.provisionalApproval)
		return phase.provisionalAt === null
			? handedIn
			: `${handedIn} · reviewer approved ${fmtDate(phase.provisionalAt)} · final check underway`
	if (phase.waitingDays === null) return handedIn
	return `${handedIn} · ${waitingLabel(phase.waitingDays)}${phase.queueTotal === null ? "" : ` · ${queueLabel(phase.queueTotal)}`}`
}

/**
 * Where an approved design's money stands and what happens next, in one line.
 *
 * The chip alone left makers waiting on a word with no amount, date or next step, and unable to tell who buys the parts. The order of operations is said outright in every stage: the card arrives by email from HCB, then the maker orders from their BOM vendors with it – Half Life never ships the parts.
 */
function fundingLine(phase: ProjectPageData["phases"][number]): string | null {
	if (phase.fundingState === "funded") {
		const returned =
			phase.fundingReturnCoins === null
				? ""
				: phase.fundingReturnPaid
					? ` ${phase.fundingReturnCoins} coins from the returned card are already in your balance.`
					: ` When HCB confirms the return, ${phase.fundingReturnCoins} coins come back to your balance.`
		return phase.fundingAmountCents === null
			? `Funded – your grant card has been issued. Check your email from HCB, then order your parts from the vendors on your BOM.${returned}`
			: `Funded ${formatUsd(phase.fundingAmountCents / 100)}${phase.fundingIssuedAt === null ? "" : ` · card issued ${fmtDate(phase.fundingIssuedAt)}`} – order your parts from the vendors on your BOM with your HCB card. Anything left unspent comes back as coins when you hand the card back.${returned}`
	}
	if (phase.fundingExportPending)
		return "In the latest payment batch – your grant has been exported to HCB and is being confirmed. You'll get an email from HCB when your card is issued, then order your parts from your BOM vendors with the card."
	if (phase.fundingState === "awaiting_funding")
		return "Awaiting funding – grant cards are issued in batches, once identity verification is complete. You'll get an email from HCB when yours is issued, then order your parts from the vendors on your BOM with the card."
	if (phase.fundingState === "queued")
		return "Funding queued – once your design reaches the unified database, your card is issued in a batch. You'll get an email from HCB before you order your parts from your BOM vendors."
	if (phase.fundingStatusUnknown)
		return "Funding status unavailable right now – if your card has been issued you'll have an email from HCB. Check back shortly if nothing arrives."
	return null
}

export function ReviewState({
	designClosed,
	projectId,
	phases,
	weekFor,
	warmup,
	hasCover,
}: {
	projectId: string
	phases: ProjectPageData["phases"]
	weekFor(phase: "DESIGN" | "BUILD"): number
	/** The design deadline has closed this project's design, so a returned one is final. */
	designClosed: boolean
	/** A warm-up project's submit sheet lives on week 0, whichever its phase. */
	warmup: boolean
	/** No cover image, no hand-in: the same gate the submit sheet and the server hold. */
	hasCover: boolean
}) {
	const { setOpenCheckpoint } = useStoreUi()

	return (
		<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<ul className="grid gap-5">
				{phases.map(p => {
					const negative = p.status === "update_requested" || p.status === "rejected"
					const remaining = Math.max(0, p.submissionLimit - p.submissionsUsed)
					const closed = designClosed && p.phase === "DESIGN"
					const waiting = waitingLine(p)
					const funding = fundingLine(p)
					return (
						<li className="grid gap-2.5" key={p.phase}>
							<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
								<span
									aria-hidden
									className={cx(
										"size-2.5 shrink-0 rounded-full",
										p.provisionalApproval ? "bg-teal" : REVIEW_STATUS_DOT[p.status],
									)}
								/>
								<span className="text-[0.95rem] font-extrabold text-navy">
									{p.phase === "DESIGN" ? "Design" : "Build"}
								</span>
								{p.provisionalApproval ? (
									<Chip tone="teal">reviewer approved · final check</Chip>
								) : (
									<Chip tone={reviewChipTone(p.status)}>{REVIEW_STATUS_TEXT[p.status]}</Chip>
								)}
								{p.fundingState && (
									<Chip tone={fundingChipTone(p.fundingState)}>{FUNDING_STATE_TEXT[p.fundingState]}</Chip>
								)}
								{p.reviewedAt !== null && (
									<span className="hand text-[0.82rem] text-navy-soft">decided {fmtDate(p.reviewedAt)}</span>
								)}
							</div>

							{waiting && <p className="hand text-[0.84rem] leading-snug text-navy-soft">{waiting}</p>}

							{funding && <p className="hand text-[0.84rem] leading-snug text-navy-soft">{funding}</p>}

							<PhaseHours phase={p} />

							{p.comments && (
								<p className="rounded-xl bg-cream px-3.5 py-2.5 text-[0.9rem] leading-snug text-navy-soft">
									{textWithImages(p.comments, "note")}
								</p>
							)}

							{p.dispute ? (
								<DisputeThread dispute={p.dispute} projectId={projectId} surface="platform" viewer="maker" />
							) : null}

							{negative && (
								<div className="flex flex-wrap items-center gap-2">
									{p.status === "update_requested" && closed && (
										<p className="text-[0.88rem] leading-snug font-semibold text-coral-deep">
											The design deadline has passed, so this design can&apos;t be submitted again.
										</p>
									)}
									{p.status === "update_requested" && !closed && remaining > 0 && (
										<>
											<Button
												aria-describedby={hasCover ? undefined : `review-cover-hint-${p.phase}`}
												disabled={!hasCover}
												onClick={() =>
													setOpenCheckpoint(warmup ? `wu-${projectId}-submit` : `w${weekFor(p.phase)}-submit`)
												}
												size="sm"
												variant="solid"
											>
												I&apos;ve made these changes, resubmit
											</Button>
											{!hasCover && (
												<span className="hand text-[0.84rem] text-coral-deep" id={`review-cover-hint-${p.phase}`}>
													Add a cover image to your project before you can submit
												</span>
											)}
										</>
									)}
									{p.status === "update_requested" && !closed && remaining === 0 && (
										<p className="text-[0.88rem] font-semibold leading-snug text-coral-deep">
											All {p.submissionLimit} submissions are used. If you think this review is wrong, open a ticket in{" "}
											<a
												className="underline decoration-dashed underline-offset-4"
												href={HELP_CHANNEL_URL}
												rel="noopener noreferrer"
												target="_blank"
											>
												#half-life-help
											</a>
											.
										</p>
									)}
								</div>
							)}
						</li>
					)
				})}
			</ul>
		</Panel>
	)
}
