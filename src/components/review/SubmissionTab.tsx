import { BomSnapshot } from "@/components/review/BomSnapshot"
import { ClaimTimer } from "@/components/review/ClaimTimer"
import { DisputePaper } from "@/components/review/DisputePaper"
import { EarlierShips } from "@/components/review/EarlierShips"
import { ExperienceCheck, type ExperienceResult } from "@/components/review/ExperienceCheck"
import { ageTone } from "@/components/review/format"
import { ImageGallery } from "@/components/review/ImageGallery"
import { Notices } from "@/components/review/Notices"
import { ReviewNotes } from "@/components/review/ReviewNotes"
import { useMediaSrc } from "@/components/review/runtime"
import { ShipTable } from "@/components/review/ShipTable"
import { TelescreenCards, TelescreenTags } from "@/components/review/TelescreenCards"
import { Paper, SafeLink, StatusTag, TierTag, TypedText } from "@/components/review/ui"
import { HardLink } from "@/components/site/HardLink"
import { formatUsd } from "@/lib/money"
import { fmtHours } from "@/lib/numbers"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

/**
 * The Submission tab, in Fabricate's order: the overview card – which took over from the page head, so the project's name, the maker, the claim and every tag sit with what was handed in – then the BOM, notes, Robert and Spork, earlier ships, the maker's other ships, their earlier hardware and the maker card.
 */
export function SubmissionTab({
	detail,
	experience,
	hidden,
	lapseLabel,
	mine,
	offline,
	onErrors,
	queueQuery,
	takenBy,
	viewer,
}: {
	detail: ReviewDetail
	/** Null where the AI check isn't run, as on T2. */
	experience: ExperienceResult | null
	hidden: boolean
	lapseLabel: string
	mine: boolean
	offline: boolean
	onErrors(errors: string[]): void
	queueQuery: string
	takenBy: string | null
	viewer: ReviewViewer
}) {
	const { breakdown, maker, project, ship } = detail
	const mediaSrc = useMediaSrc()
	const pending = ship.status === "pending"
	const design = ship.kind === "design"
	return (
		<div className="review-layout__main" hidden={hidden}>
			<Notices detail={detail} />
			<Paper
				className="review-overview"
				meta={
					<>
						{project.theme} ·{" "}
						{viewer.isAdmin ? <HardLink href={`/admin/users/${maker.id}`}>{maker.name}</HardLink> : maker.name} ·
						submitted {ship.submittedAt},{" "}
						<span className={pending ? `tone-${ageTone(ship.ageDays)}` : undefined}>{ship.ageDays}d ago</span>
						{" · "}
						{offline && mine ? (
							"reviewing offline: the claim is taken when you send it"
						) : ship.claimExpiresAt && (mine || takenBy) ? (
							<>
								claimed by {mine ? "you" : takenBy} · <ClaimTimer expiresAt={ship.claimExpiresAt} />
							</>
						) : pending ? (
							"unclaimed"
						) : (
							`reviewed by ${ship.decision?.reviewerName ?? "—"}`
						)}
					</>
				}
				title={project.title}
			>
				<div className="paper-stack" style={{ gap: "var(--space-1)" }}>
					<p className="review-overview__tags">
						{ship.resubmission ? <StatusTag status="resubmission" /> : null}
						<StatusTag status={ship.kind} />
						<StatusTag status={ship.status} />
						<TierTag requested={project.tier === null} tier={project.tier ?? project.requestedTier} />
						{maker.fraudFlagged ? <StatusTag label="Flagged account" status="flagged" /> : null}
						{maker.verificationStatus !== null && maker.verificationStatus !== "verified" ? (
							<StatusTag label={`Identity ${maker.verificationStatus}`} status="unverified" />
						) : null}
						<TelescreenTags telescreen={detail.telescreen} />
						{detail.dispute && !detail.dispute.resolvedAt ? <StatusTag label="Disputed" status="flagged" /> : null}
					</p>
					{/* A build's write-up has its own panel below, where its demo would be. */}
					{ship.notes && !hasWriteup(ship) ? <TypedText text={ship.notes} /> : null}
					{ship.extraNotes ? (
						<div>
							<p className="field__label">Maker&rsquo;s notes</p>
							<TypedText text={ship.extraNotes} />
						</div>
					) : null}
					{project.description ? (
						<p className="field__hint" style={{ whiteSpace: "pre-wrap" }}>
							{project.description}
						</p>
					) : null}
					<dl className="dl review-facts">
						<div>
							<dt>Repository</dt>
							<dd>
								<SafeLink href={project.repoLink} />
							</dd>
						</div>
						<div>
							<dt>Week</dt>
							<dd>
								{ship.submittedInWeek ?? "—"}
								{ship.onTime ? " · on time" : " · late"}
							</dd>
						</div>
						<div>
							<dt>Hours</dt>
							<dd>
								{fmtHours(breakdown.journalHoursClaimed)} journal claimed · {fmtHours(breakdown.journalHours)} counted
								{breakdown.hackatimeHours > 0 ? ` · ${fmtHours(breakdown.hackatimeHours)} Hackatime` : ""}
								{lapseLabel} · <strong>{fmtHours(breakdown.effectiveHours)} total</strong>
							</dd>
						</div>
						{design ? (
							<div>
								<dt>Funding</dt>
								<dd>
									{ship.fundingDeclined
										? "Declined – building with their own parts"
										: [
												project.requestedTier === null
													? "No tier requested"
													: `Tier ${project.requestedTier} requested`,
												ship.requestedBomUsd === null ? null : `${formatUsd(ship.requestedBomUsd)} BOM`,
												ship.fundingCapUsd === null ? null : `capped at ${formatUsd(ship.fundingCapUsd)}`,
												ship.partialFundingAccepted ? "accepts partial funding" : null,
											]
												.filter(Boolean)
												.join(" · ")}
								</dd>
							</div>
						) : (
							<BuildFacts ship={ship} />
						)}
					</dl>
					<ImageGallery urls={ship.imageUrls} />
				</div>
			</Paper>

			{/* The submit sheet tells makers reviewers watch the demo first, so it gets a player of its own rather than a thumbnail in the gallery. */}
			{ship.demoVideoUrl ? (
				<Paper title="Demo video">
					<p className="field__hint">
						About 30 seconds of the project doing what it was built to do, with the maker explaining it over the top.
					</p>
					{/* biome-ignore lint/a11y/useMediaCaption: a participant upload, and there is no caption file to point a track at. An empty track is announced as an empty caption, which is worse than none. */}
					<video className="review-demo" controls playsInline preload="metadata" src={mediaSrc(ship.demoVideoUrl)} />
				</Paper>
			) : null}
			{hasWriteup(ship) ? <WriteupPaper ship={ship} /> : null}

			{detail.bom.length > 0 ? (
				<Paper title="BOM">
					<BomSnapshot lines={detail.bom} taxShippingUsd={detail.bomTaxShippingUsd} />
				</Paper>
			) : null}

			<ReviewNotes detail={detail} viewer={viewer} />

			<TelescreenCards isAdmin={viewer.isAdmin} shipId={ship.id} telescreen={detail.telescreen} />

			{detail.dispute ? (
				<DisputePaper
					canSendBack={viewer.canOverride}
					detail={detail}
					isAdmin={viewer.isAdmin}
					onError={onErrors}
					viewerId={viewer.id}
				/>
			) : null}

			<EarlierShips detail={detail} queueQuery={queueQuery} />

			{detail.makerShips.length > 0 ? (
				<Paper title="Other ships by this maker">
					<ShipTable queueQuery={queueQuery} rows={detail.makerShips} showMaker={false} />
				</Paper>
			) : null}

			{offline || !experience ? null : <ExperienceCheck result={experience} />}

			<Paper title="Maker">
				<dl className="dl review-facts">
					<div>
						<dt>Name</dt>
						<dd>{maker.name}</dd>
					</div>
					<div>
						<dt>Slack</dt>
						<dd>{maker.slackId ?? "—"}</dd>
					</div>
					{viewer.seesEmail ? (
						<div>
							<dt>Email</dt>
							<dd>{maker.email ?? "—"}</dd>
						</div>
					) : null}
					{viewer.seesRiskFlags ? (
						<div>
							<dt>Identity</dt>
							<dd>{maker.verificationStatus ?? "—"}</dd>
						</div>
					) : null}
				</dl>
			</Paper>
		</div>
	)
}

type Ship = ReviewDetail["ship"]

/** A build handed in as not working yet: its write-up in two halves, or, from before the split, whole in its notes. */
const hasWriteup = (ship: Ship): boolean =>
	ship.kind === "build" && Boolean(ship.failureWhatBroke || ship.failureHowToFix || (!ship.demoVideoUrl && ship.notes))

/** What a build says of itself, as Fabricate's overview lists it. The submit sheet takes a demo video from a build that works and a write-up from one that doesn't. */
function BuildFacts({ ship }: { ship: Ship }) {
	const mediaSrc = useMediaSrc()
	const writeup = hasWriteup(ship)
	return (
		<>
			<div>
				<dt>Demo video</dt>
				<dd>
					{ship.demoVideoUrl ? (
						<a href={mediaSrc(ship.demoVideoUrl)} rel="noopener noreferrer" target="_blank">
							Open video
						</a>
					) : (
						"None"
					)}
				</dd>
			</div>
			{ship.demoVideoUrl || writeup ? (
				<div>
					<dt>Works</dt>
					<dd>{writeup ? "Not yet" : "Yes"}</dd>
				</div>
			) : null}
		</>
	)
}

/** The write-up stands in for the demo video, so it sits where the video would: a panel of its own under the overview. */
function WriteupPaper({ ship }: { ship: Ship }) {
	const split = Boolean(ship.failureWhatBroke || ship.failureHowToFix)
	return (
		<Paper title="Write-up">
			<div className="paper-stack" style={{ gap: "var(--space-1)" }}>
				<p className="field__hint">Handed in as not working yet, with this in place of a demo video.</p>
				{split ? (
					<>
						{ship.failureWhatBroke ? (
							<div>
								<p className="field__label">What broke</p>
								<TypedText text={ship.failureWhatBroke} />
							</div>
						) : null}
						{ship.failureHowToFix ? (
							<div>
								<p className="field__label">How the maker would fix it</p>
								<TypedText text={ship.failureHowToFix} />
							</div>
						) : null}
					</>
				) : (
					<div>
						<p className="field__label">Why it does not work yet</p>
						<TypedText text={ship.notes ?? ""} />
					</div>
				)}
			</div>
		</Paper>
	)
}
