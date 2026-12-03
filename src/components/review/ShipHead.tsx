import type { Route } from "next"
import { BackLinks } from "@/components/review/BackLinks"
import { ageTone } from "@/components/review/format"
import { TelescreenTags } from "@/components/review/TelescreenCards"
import { PageHead, StatusTag, TierTag } from "@/components/review/ui"
import { HardLink } from "@/components/site/HardLink"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

export function ShipHead({
	back,
	detail,
	queueQuery,
	viewer,
}: {
	back: Route
	detail: ReviewDetail
	queueQuery: string
	viewer: ReviewViewer
}) {
	const { maker, project, ship } = detail
	const pending = ship.status === "pending"
	return (
		<PageHead
			className="page-head--pinned page-head--compact"
			eyebrow={
				<>
					<span style={{ whiteSpace: "nowrap" }}>
						<BackLinks back={back} last={detail.lastDecisionId} queueQuery={queueQuery} /> {project.theme} ·{" "}
						{viewer.isAdmin ? <HardLink href={`/admin/users/${maker.id}`}>{maker.name}</HardLink> : maker.name} ·
						submitted <span className={pending ? `tone-${ageTone(ship.ageDays)}` : undefined}>{ship.ageDays}d ago</span>{" "}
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
	)
}
