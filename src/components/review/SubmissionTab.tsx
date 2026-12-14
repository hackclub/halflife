import { BomSnapshot } from "@/components/review/BomSnapshot"
import { ClaimTimer } from "@/components/review/ClaimTimer"
import { DisputePaper } from "@/components/review/DisputePaper"
import { EarlierShips } from "@/components/review/EarlierShips"
import { ExperienceCheck, type ExperienceResult } from "@/components/review/ExperienceCheck"
import { ageTone } from "@/components/review/format"
import { ImageGallery } from "@/components/review/ImageGallery"
import { Notices } from "@/components/review/Notices"
import { ReviewNotes } from "@/components/review/ReviewNotes"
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
					{/* A build handed in without a demo video carries its failure write-up in two halves; an older hand-in carries the whole write-up in its notes. */}
					{ship.kind === "build" && (ship.failureWhatBroke || ship.failureHowToFix) ? (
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
					) : ship.notes ? (
						<div>
							{/* A build's notes are the write-up it was handed in with instead of a demo video. */}
							{ship.kind === "build" ? <p className="field__label">Why it does not work yet</p> : null}
							<TypedText text={ship.notes} />
						</div>
					) : null}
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
						) : null}
					</dl>
					<ImageGallery urls={ship.imageUrls} />
				</div>
			</Paper>

			{design && detail.bom.length > 0 ? (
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
