"use client"

import type { Route } from "next"
import Link from "next/link"
import { useMediaSrc } from "@/components/review/runtime"
import { shipHref, telescreenHref } from "@/components/review/shipRoutes"
import { isSafeUrl, SafeLink } from "@/components/review/ui"
import { type ReviewTab, TAB_LABELS } from "@/components/review/useReviewTab"
import type { ReviewDetail } from "@/lib/review-platform/types"

/**
 * The review's tab bar, which leads the page now that Fabricate's review has no page head: back to the queue, the three tabs, a quiet link to the ship decided last, and the demo video, repo, Telescreen, skip and claim buttons. While the checklist is hidden, a button here brings it back.
 */
export function ReviewTabs({
	back,
	canClaim,
	checklist,
	claim,
	detail,
	pending,
	queueQuery,
	showTab,
	skip,
	tab,
}: {
	back: Route
	canClaim: boolean
	/** The checklist's progress and how to show it again, while it is hidden. */
	checklist: { done: number; show(): void; total: number } | null
	claim(): Promise<boolean>
	detail: ReviewDetail
	pending: boolean
	queueQuery: string
	showTab(next: ReviewTab): void
	skip(): Promise<void>
	tab: ReviewTab
}) {
	const { maker, project, ship } = detail
	const mediaSrc = useMediaSrc()
	return (
		<nav aria-label="Review sections" className="tabs tabs--review">
			<Link aria-label="Back to reviews" className="tabs__back" href={back}>
				←
			</Link>
			{TAB_LABELS.map(([id, label]) => (
				<button
					aria-pressed={tab === id}
					className={tab === id ? "tabs__tab is-active" : "tabs__tab"}
					key={id}
					onClick={() => showTab(id)}
					type="button"
				>
					{id === "deflation" ? `${label} (${detail.entries.length})` : label}
				</button>
			))}
			<div className="tabs__aside">
				{detail.lastDecisionId ? (
					<Link
						className="tabs__last"
						href={shipHref(detail.lastDecisionId, queueQuery)}
						title="The ship you decided last"
					>
						↩ last review
					</Link>
				) : null}
				{checklist ? (
					<button className="btn btn--outline" onClick={() => checklist.show()} type="button">
						Checklist {checklist.done}/{checklist.total}
					</button>
				) : null}
				{ship.demoVideoUrl ? (
					<a className="btn btn--outline" href={mediaSrc(ship.demoVideoUrl)} rel="noopener noreferrer" target="_blank">
						Demo
					</a>
				) : null}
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
