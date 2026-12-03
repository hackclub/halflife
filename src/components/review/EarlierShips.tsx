import Link from "next/link"
import { shipHref } from "@/components/review/shipRoutes"
import { Paper, StatusTag } from "@/components/review/ui"
import type { ReviewDetail } from "@/lib/review-platform/types"

/** The project's earlier hand-ins and their reviews, led by what the maker says changed since the last one (Fabricate's "Changes since last review"). */
export function EarlierShips({ detail, queueQuery }: { detail: ReviewDetail; queueQuery: string }) {
	return (
		<Paper title="Earlier ships of this project">
			{detail.ship.changesSinceLast ? (
				<>
					<p className="field__label">Changes since last review</p>
					<p style={{ whiteSpace: "pre-wrap" }}>{detail.ship.changesSinceLast}</p>
					<p className="field__label" style={{ marginTop: "var(--space-1)" }}>
						Previous reviews
					</p>
				</>
			) : null}
			{detail.history.length > 0 ? (
				<ul className="paper-stack" style={{ gap: "0.75rem" }}>
					{detail.history.map(item => (
						<li key={item.id}>
							<p className="entry__date">
								<Link href={shipHref(item.id, queueQuery)}>
									<StatusTag status={item.kind} />
								</Link>
								{" · "}
								<StatusTag status={item.status} />
								{item.status === "approved" && item.kind === "design" && item.tier !== null ? ` T${item.tier}` : ""}
								{" · "}
								{item.reviewerName ?? "—"} · {item.reviewedAt ?? item.submittedAt}
							</p>
							{item.feedback ? <p style={{ whiteSpace: "pre-wrap" }}>{item.feedback}</p> : null}
							{item.reason ? (
								<p className="field__hint" style={{ whiteSpace: "pre-wrap" }}>
									Internal: {item.reason}
								</p>
							) : null}
						</li>
					))}
				</ul>
			) : (
				<p className="field__hint">Nothing here.</p>
			)}
		</Paper>
	)
}
