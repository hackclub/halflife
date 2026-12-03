import { BomSnapshot } from "@/components/review/BomSnapshot"
import { ClaimTimer } from "@/components/review/ClaimTimer"
import { DisputePaper } from "@/components/review/DisputePaper"
import { EarlierShips } from "@/components/review/EarlierShips"
import { ExperienceCheck } from "@/components/review/ExperienceCheck"
import { formatDollars, formatHours } from "@/components/review/format"
import { ImageGallery } from "@/components/review/ImageGallery"
import { Notices } from "@/components/review/Notices"
import { ReviewNotes } from "@/components/review/ReviewNotes"
import { ShipTable } from "@/components/review/ShipTable"
import { TelescreenCards } from "@/components/review/TelescreenCards"
import { Paper, SafeLink } from "@/components/review/ui"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

export function SubmissionTab({
	detail,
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
			<TelescreenCards isAdmin={viewer.isAdmin} shipId={ship.id} telescreen={detail.telescreen} />
			<Paper
				meta={
					offline && mine ? (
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
						{formatHours(breakdown.journalHoursClaimed)} journal claimed · {formatHours(breakdown.journalHours)} counted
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
											project.requestedTier === null ? "No tier requested" : `Tier ${project.requestedTier} requested`,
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

			{detail.dispute ? <DisputePaper canSendBack={viewer.canOverride} detail={detail} onError={onErrors} /> : null}

			<EarlierShips detail={detail} queueQuery={queueQuery} />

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

			{offline ? null : <ExperienceCheck shipId={ship.id} />}

			<Paper title="Other ships by this maker">
				<ShipTable queueQuery={queueQuery} rows={detail.makerShips} showMaker={false} />
			</Paper>
		</div>
	)
}
