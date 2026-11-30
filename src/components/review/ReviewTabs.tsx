"use client"

import { telescreenHref } from "@/components/review/shipRoutes"
import { isSafeUrl, SafeLink } from "@/components/review/ui"
import { type ReviewTab, TAB_LABELS } from "@/components/review/useReviewTab"
import type { ReviewDetail } from "@/lib/review-platform/types"

export function ReviewTabs({
	canClaim,
	claim,
	detail,
	pending,
	showTab,
	skip,
	tab,
}: {
	canClaim: boolean
	claim(): Promise<boolean>
	detail: ReviewDetail
	pending: boolean
	showTab(next: ReviewTab): void
	skip(): Promise<void>
	tab: ReviewTab
}) {
	const { maker, project, ship } = detail
	return (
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
	)
}
