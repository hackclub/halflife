"use client"

import { type CSSProperties, lazy, Suspense, useCallback, useEffect, useState } from "react"
import { AdjustableJournal } from "@/components/review/AdjustHours"
import { BackLinks } from "@/components/review/BackLinks"
import { BomSnapshot } from "@/components/review/BomSnapshot"
import { ClaimTimer } from "@/components/review/ClaimTimer"
import { DecidedPanel } from "@/components/review/DecidedPanel"
import { DecisionPanel } from "@/components/review/DecisionPanel"
import { DisputePaper } from "@/components/review/DisputePaper"
import { EarlierShips } from "@/components/review/EarlierShips"
import type { EntrySave } from "@/components/review/EntryReview"
import { ExperienceCheck } from "@/components/review/ExperienceCheck"
import { ageTone, formatDollars, formatDuration, formatHours } from "@/components/review/format"
import { useStoredToggle, useStoredWidth } from "@/components/review/hooks"
import { ImageGallery } from "@/components/review/ImageGallery"
import { Notices } from "@/components/review/Notices"
import { PendingJournal } from "@/components/review/PendingJournal"
import { ResizeHandle } from "@/components/review/ResizeHandle"
import { ReviewNotes } from "@/components/review/ReviewNotes"
import { useReviewRuntime } from "@/components/review/runtime"
import { ShipTable } from "@/components/review/ShipTable"
import { nextShipHref, queueHref, telescreenHref } from "@/components/review/shipRoutes"
import { TelescreenCards, TelescreenTags } from "@/components/review/TelescreenCards"
import { isSafeUrl, PageHead, Paper, SafeLink, StatusTag, TierTag } from "@/components/review/ui"
import { useClaimOnArrival } from "@/components/review/useClaimOnArrival"
import { useKeepScrollAcrossReload } from "@/components/review/useKeepScrollAcrossReload"
import { TAB_LABELS, useReviewTab } from "@/components/review/useReviewTab"
import { HardLink } from "@/components/site/HardLink"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

const FileViewer = lazy(() => import("@/components/review/FileViewer"))

/**
 * The review screen: Fabricate's `Admin/Ships/Show`, on Half Life's data.
 *
 * Kept from Fabricate: the three tabs, the claim and its timer, per-entry deflation, the resizable decision panel, drafts that survive a reload, and the c/s/n/d keys. Left out because Half Life has nothing they could run on: every AI check but the experience check (cart, README, follow-up, image reuse, and Claude's look at a Spork flag), the repo checklist, Slack threads, scraps and the early kit, and review telemetry. Flags and notes are kept, and take the place of the decision's internal note (see ReviewNotes). The YSWS justification composer is kept: a decision made here writes Fabricate's account to the row (see lib/review-platform/justification). Robert and Spork are kept (see lib/telescreen). Added because Half Life has them and Fabricate does not: Hackatime hours in the hours total, disputes, and the fraud and verification warnings.
 */
export function ShipReview({
	detail,
	queueQuery = "",
	viewer,
}: {
	detail: ReviewDetail
	queueQuery?: string
	viewer: ReviewViewer
}) {
	return (
		<ShipReviewInner
			detail={detail}
			key={detail.ship.id}
			links={{ back: queueHref(queueQuery), next: nextShipHref(detail.nextId, queueQuery) }}
			viewer={viewer}
		/>
	)
}

function ShipReviewInner({
	detail,
	links: { back: backHref, next: nextHref },
	viewer,
}: {
	detail: ReviewDetail
	links: { back: ReturnType<typeof queueHref>; next: ReturnType<typeof nextShipHref> }
	viewer: ReviewViewer
}) {
	const runtime = useReviewRuntime()
	const { breakdown, entries, maker, project, ship } = detail
	const pending = ship.status === "pending"
	const design = ship.kind === "design"

	const [now, setNow] = useState(() => Date.now())
	const { filesOpened, showTab, tab } = useReviewTab()
	useKeepScrollAcrossReload(ship.id)
	const [decisionOpen, setDecisionOpen] = useStoredToggle("halflife:review-decision")
	const [decisionWidth, setDecisionWidth] = useStoredWidth("halflife:review-decision-width", 416)
	const [errors, setErrors] = useState<string[]>([])
	const [acting, setActing] = useState(false)
	const [entrySaves, setEntrySaves] = useState<{ [_: string]: EntrySave }>({})

	const claimLive = ship.claimExpiresAt !== null && Date.parse(ship.claimExpiresAt) > now
	const mine = claimLive && ship.claimedByViewer
	const takenBy = pending && claimLive && !ship.claimedByViewer ? ship.claimerName : null
	const canClaim = pending && ship.reviewable && !mine && !takenBy
	const filesView = tab === "files" && project.githubRepo !== null

	const savingEntries = Object.keys(entrySaves)
	const failedEntry = savingEntries.find(id => entrySaves[id] === "error")
	const busy = acting || savingEntries.length > 0
	const entrySaving = useCallback(
		(id: string, state: EntrySave) =>
			setEntrySaves(saves => {
				if ((saves[id] ?? null) === state) return saves
				const next = { ...saves }
				if (state) next[id] = state
				else delete next[id]
				return next
			}),
		[],
	)

	useEffect(() => {
		if (!ship.claimExpiresAt) return
		const id = setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(ship.claimExpiresAt) - Date.now()))
		return () => clearTimeout(id)
	}, [ship.claimExpiresAt])

	// The decision width on the document as well as the layout: the main column is the review's scroll box (see "Half Life" in styles/app.css) and has to stop where the decision panel starts, but it is the layout's parent, so it cannot read the layout's own value.
	useEffect(() => {
		const root = document.documentElement
		root.style.setProperty("--review-decision", `${decisionWidth}px`)
		return () => void root.style.removeProperty("--review-decision")
	}, [decisionWidth])

	// Fabricate's warm-up: the file viewer starts reading this repository shortly after the page opens, and the next ship's a little later, so the Files tab – and the next review – open on files that are already there. Best-effort: a repository GitHub will not hand over just opens cold.
	useEffect(() => {
		async function prepare(id: string, rank: number): Promise<void> {
			try {
				// biome-ignore lint/correctness/noUndeclaredDependencies: a bundler alias for the vendored file viewer (turbopack.resolveAlias in next.config.ts), not a package
				const hurt = await import("@review/hurt")
				await hurt.preprocessShip(id, rank)
			} catch {
				// Only a warm-up; the tab still loads on demand.
			}
		}
		const timers = [
			...(project.githubRepo ? [window.setTimeout(() => void prepare(ship.id, 0), 1500)] : []),
			...(detail.nextId ? [window.setTimeout(() => void prepare(detail.nextId ?? "", 1), 4000)] : []),
		]
		return () => {
			for (const timer of timers) window.clearTimeout(timer)
		}
	}, [detail.nextId, project.githubRepo, ship.id])

	// Leaving the screen while holding the claim hands it back, as Fabricate does, so the next reviewer is not locked out for the rest of the timer.
	useEffect(() => {
		if (!mine) return
		const path = `/reviews/${ship.id}`
		return () => {
			if (location.pathname === path) return
			void runtime.releaseQuietly(ship.id, true)
		}
	}, [mine, runtime, ship.id])

	const claim = useCallback(async (): Promise<boolean> => {
		setErrors([])
		try {
			await runtime.claim(ship.id)
			setNow(Date.now())
			runtime.refresh()
			return true
		} catch (err) {
			setErrors([err instanceof Error ? err.message : "Couldn't claim this review"])
			return false
		}
	}, [runtime, ship.id])

	useClaimOnArrival({ canClaim, claim, mine, nextHref })

	const skip = useCallback(async () => {
		if (mine) await runtime.releaseQuietly(ship.id)
		runtime.push(nextHref)
	}, [mine, nextHref, runtime, ship.id])

	const toggleDecision = useCallback(() => setDecisionOpen(!decisionOpen), [decisionOpen, setDecisionOpen])

	// Fabricate's review keys. Ignored while typing, so a "c" in a message is a "c".
	useEffect(() => {
		function onKey(e: KeyboardEvent): void {
			if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
			if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']")) return
			if (e.key === "c" && canClaim) void claim()
			else if (e.key === "s" && pending) void skip()
			else if (e.key === "n" && detail.nextId) runtime.push(nextHref)
			else if (e.key === "d" && filesView) toggleDecision()
			else return
			e.preventDefault()
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [canClaim, claim, detail.nextId, filesView, nextHref, pending, runtime, skip, toggleDecision])

	const claimedSeconds = entries.reduce((sum, e) => sum + e.secondsSpent, 0)
	const countedSeconds = entries.reduce(
		(sum, e) => sum + (e.countsHours ? (e.approvedSeconds ?? e.secondsSpent) : 0),
		0,
	)
	const lapseSeconds = entries.reduce((sum, e) => sum + e.timelapseSeconds, 0)
	const lapseLabel = lapseSeconds > 0 ? ` · ${formatDuration(lapseSeconds)} recorded` : ""

	const tools = (
		<button aria-pressed={decisionOpen} className="review-files__tool" onClick={toggleDecision} type="button">
			{decisionOpen ? "Hide decision" : "Show decision"}
		</button>
	)

	return (
		<>
			<PageHead
				className="page-head--pinned page-head--compact"
				eyebrow={
					<>
						<span style={{ whiteSpace: "nowrap" }}>
							<BackLinks back={backHref} last={detail.lastDecisionId} /> {project.theme} ·{" "}
							{viewer.isAdmin ? <HardLink href={`/admin/users/${maker.id}`}>{maker.name}</HardLink> : maker.name} ·
							submitted{" "}
							<span className={pending ? `tone-${ageTone(ship.ageDays)}` : undefined}>{ship.ageDays}d ago</span>{" "}
							{ship.resubmission ? <StatusTag status="resubmission" /> : null} <StatusTag status={ship.kind} />{" "}
							<StatusTag status={ship.status} />{" "}
							<TierTag requested={project.tier === null} tier={project.tier ?? project.requestedTier} />
						</span>
						{maker.fraudFlagged ? (
							<>
								{" "}
								<StatusTag label="Flagged account" status="flagged" />
							</>
						) : null}
						{maker.verificationStatus !== null && maker.verificationStatus !== "verified" ? (
							<>
								{" "}
								<StatusTag label={`Identity ${maker.verificationStatus}`} status="unverified" />
							</>
						) : null}
						<TelescreenTags telescreen={detail.telescreen} />
						{detail.dispute && !detail.dispute.resolvedAt ? (
							<>
								{" "}
								<StatusTag label="Disputed" status="flagged" />
							</>
						) : null}
					</>
				}
				title={project.title}
			/>

			<nav aria-label="Review sections" className="tabs tabs--review">
				{TAB_LABELS.map(([id, label]) => (
					<button
						className={tab === id ? "tabs__tab is-active" : "tabs__tab"}
						key={id}
						onClick={() => showTab(id)}
						type="button"
					>
						{label}
					</button>
				))}
				<div className="tabs__aside">
					{isSafeUrl(project.repoLink) ? (
						<SafeLink className="btn btn--outline" href={project.repoLink}>
							Repo
						</SafeLink>
					) : null}
					{maker.hasTelescreen ? (
						<a className="btn btn--outline" href={telescreenHref(ship.id)} rel="noopener noreferrer" target="_blank">
							Telescreen
						</a>
					) : null}
					{pending ? (
						<button className="btn btn--outline" onClick={() => void skip()} type="button">
							Skip
						</button>
					) : null}
					{canClaim ? (
						<button className="btn btn--solid" onClick={() => void claim()} type="button">
							Claim review
						</button>
					) : null}
				</div>
			</nav>

			<div
				className={filesView ? "review-layout review-layout--files" : "review-layout"}
				style={{ "--review-decision": `${decisionWidth}px` } satisfies CSSProperties}
			>
				{filesOpened ? (
					<div className="review-layout__main review-files" hidden={tab !== "files"}>
						{project.githubRepo ? (
							<Suspense fallback={<p className="field__hint">Loading the file viewer…</p>}>
								<FileViewer repo={project.githubRepo} submissionId={ship.id} tools={tools} />
							</Suspense>
						) : (
							<Paper title="Files">
								<p>
									The file viewer reads GitHub repositories, and this project&rsquo;s repository link isn&rsquo;t one:{" "}
									<SafeLink href={project.repoLink} />
								</p>
							</Paper>
						)}
					</div>
				) : null}

				<div className="review-layout__main deflation" hidden={tab !== "deflation"}>
					<h2 className="page-head__eyebrow">
						Journal ({entries.length} entries · {formatDuration(claimedSeconds)} claimed ·{" "}
						{formatDuration(countedSeconds)} counted{lapseLabel})
					</h2>
					{pending && !mine ? (
						<p className="field__hint">Claim this review to change what an entry counts as.</p>
					) : null}
					{ship.canAdjustHours ? (
						<AdjustableJournal approvedHours={ship.decision?.hours ?? null} entries={entries} shipId={ship.id} />
					) : (
						<PendingJournal
							editable={pending && viewer.canReviewHours}
							entries={entries}
							mine={mine}
							onSaving={entrySaving}
						/>
					)}
				</div>

				<div className="review-layout__main" hidden={tab !== "submission"}>
					<Notices detail={detail} />
					<TelescreenCards isAdmin={viewer.isAdmin} shipId={ship.id} telescreen={detail.telescreen} />
					<Paper
						meta={
							runtime.offline && mine ? (
								"Reviewing offline: the claim is taken when you send it"
							) : ship.claimExpiresAt && (mine || takenBy) ? (
								<>
									Claimed by {mine ? "you" : takenBy} · <ClaimTimer expiresAt={ship.claimExpiresAt} />
								</>
							) : pending ? (
								"Unclaimed"
							) : (
								`Reviewer: ${ship.decision?.reviewerName ?? "—"}`
							)
						}
						title="Submission"
					>
						{ship.notes ? <p style={{ whiteSpace: "pre-wrap" }}>{ship.notes}</p> : null}
						{ship.extraNotes ? (
							<>
								<p className="field__label">Maker&rsquo;s notes</p>
								<p style={{ whiteSpace: "pre-wrap" }}>{ship.extraNotes}</p>
							</>
						) : null}
						{project.description ? (
							<p className="field__hint" style={{ whiteSpace: "pre-wrap" }}>
								{project.description}
							</p>
						) : null}
						<dl className="dl" style={{ marginTop: "var(--space-1)" }}>
							<dt>Repository</dt>
							<dd>
								<SafeLink href={project.repoLink} />
							</dd>
							<dt>Theme</dt>
							<dd>{project.theme}</dd>
							<dt>Week</dt>
							<dd>
								{ship.submittedInWeek ?? "—"}
								{ship.onTime ? " · on time" : " · late"} · submitted {ship.submittedAt}
							</dd>
							<dt>Hours</dt>
							<dd>
								{formatHours(breakdown.journalHoursClaimed)} journal claimed · {formatHours(breakdown.journalHours)}{" "}
								counted
								{breakdown.hackatimeHours > 0 ? ` · ${formatHours(breakdown.hackatimeHours)} Hackatime` : ""}
								{lapseLabel} · <strong>{formatHours(breakdown.effectiveHours)} total</strong>
							</dd>
							{design ? (
								<>
									<dt>Funding</dt>
									<dd>
										{ship.fundingDeclined
											? "Declined – building with their own parts"
											: [
													project.requestedTier === null
														? "No tier requested"
														: `Tier ${project.requestedTier} requested`,
													ship.requestedBomUsd === null ? null : `${formatDollars(ship.requestedBomUsd)} BOM`,
													ship.fundingCapUsd === null ? null : `capped at ${formatDollars(ship.fundingCapUsd)}`,
													ship.partialFundingAccepted ? "accepts partial funding" : null,
												]
													.filter(Boolean)
													.join(" · ")}
									</dd>
								</>
							) : null}
						</dl>
						<ImageGallery urls={ship.imageUrls} />
						{design && detail.bom.length > 0 ? (
							<BomSnapshot lines={detail.bom} taxShippingUsd={detail.bomTaxShippingUsd} />
						) : null}
					</Paper>

					<ReviewNotes detail={detail} viewer={viewer} />

					{detail.dispute ? (
						<DisputePaper canSendBack={viewer.canOverride} detail={detail} onError={setErrors} />
					) : null}

					<EarlierShips detail={detail} />

					<Paper title="Maker">
						<dl className="dl">
							<dt>Name</dt>
							<dd>{maker.name}</dd>
							<dt>Slack</dt>
							<dd>{maker.slackId ?? "—"}</dd>
							{viewer.seesEmail ? (
								<>
									<dt>Email</dt>
									<dd>{maker.email ?? "—"}</dd>
								</>
							) : null}
							{viewer.seesRiskFlags ? (
								<>
									<dt>Identity</dt>
									<dd>{maker.verificationStatus ?? "—"}</dd>
								</>
							) : null}
						</dl>
					</Paper>

					{runtime.offline ? null : <ExperienceCheck shipId={ship.id} />}

					<Paper title="Other ships by this maker">
						<ShipTable rows={detail.makerShips} showMaker={false} />
					</Paper>
				</div>

				{!filesView || decisionOpen ? (
					<ResizeHandle
						edge="start"
						label="Resize decision panel"
						max={960}
						min={300}
						onResize={setDecisionWidth}
						width={decisionWidth}
					/>
				) : null}
				<aside className="review-layout__aside" hidden={filesView && !decisionOpen}>
					{pending ? (
						<DecisionPanel
							busy={busy}
							detail={detail}
							errors={errors}
							failedEntry={failedEntry ?? null}
							mine={mine}
							nextHref={nextHref}
							onActing={setActing}
							onErrors={setErrors}
							onShowEntry={id => {
								showTab("deflation")
								requestAnimationFrame(() => {
									const input = document.querySelector(`#approved-${id}`)
									input?.scrollIntoView({ block: "center" })
									if (input instanceof HTMLElement) input.focus({ preventScroll: true })
								})
							}}
							savingEntries={savingEntries.length}
							takenBy={takenBy}
							viewer={viewer}
						/>
					) : (
						<DecidedPanel detail={detail} errors={errors} onErrors={setErrors} viewer={viewer} />
					)}
				</aside>
			</div>
		</>
	)
}
