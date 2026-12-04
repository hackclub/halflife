import Link from "next/link"
import { shipHref } from "@/components/review/shipRoutes"
import { Paper, StatusTag, TypedText } from "@/components/review/ui"
import type { ReviewDetail } from "@/lib/review-platform/types"

/** The project's earlier hand-ins and their reviews, led by what the maker says changed since the last one (Fabricate's "Maker's changes"). Nothing at all when the project has neither. */
export function EarlierShips({ detail, queueQuery }: { detail: ReviewDetail; queueQuery: string }) {
	const { changesSinceLast } = detail.ship
	if (detail.history.length === 0 && !changesSinceLast) return null
	return (
		<Paper title="Earlier ships of this project">
			{changesSinceLast ? (
				<div className="paper-section">
					<p className="field__label">Maker&rsquo;s changes</p>
					<TypedText text={changesSinceLast} />
				</div>
			) : null}
			{detail.history.length > 0 ? (
				<div className="paper-section">
					{changesSinceLast ? <p className="field__label">Previous reviews</p> : null}
					<ul className="paper-stack" style={{ gap: "0.75rem" }}>
						{detail.history.map(item => (
							<li key={item.id}>
								<p className="entry__date">
									<Link href={shipHref(item.id, queueQuery)}>
										<StatusTag status={item.kind} />
									</Link>{" "}
									<StatusTag status={item.status} />
									{item.status === "approved" && item.kind === "design" && item.tier !== null ? ` T${item.tier}` : ""}
									{" · "}
									{item.reviewerName ?? "—"} · {item.reviewedAt ?? item.submittedAt}
								</p>
								{item.feedback ? <TypedText text={item.feedback} /> : null}
								{item.reason ? (
									<p className="field__hint typed-text" style={{ whiteSpace: "pre-wrap" }}>
										Internal: {item.reason}
									</p>
								) : null}
							</li>
						))}
					</ul>
				</div>
			) : null}
		</Paper>
	)
}
