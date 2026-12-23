"use client"

import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { FilterTabs, QueueFacetSelect, QueueSearch } from "@/components/review/QueueControls"
import { ShipTable } from "@/components/review/ShipTable"
import { PageHead, Paper } from "@/components/review/ui"
import { useQueueFilters } from "@/components/review/useQueueFilters"
import { HardLink } from "@/components/site/HardLink"
import { type QueueFilters, queueFilterParams } from "@/lib/review-platform/queue-filters"
import type { ReviewQueue, ReviewStatus } from "@/lib/review-platform/types"

interface Filters extends QueueFilters {
	mine: boolean
	status: ReviewStatus
}

const STATUSES: readonly ReviewStatus[] = Object.freeze(["pending", "approved", "returned", "rejected"])
const KINDS: readonly Filters["kind"][] = Object.freeze(["design", "build"])
const FLAGGED: readonly { label: string; value: Filters["flagged"] }[] = Object.freeze([
	{ label: "all", value: "" },
	{ label: "flagged", value: "yes" },
	{ label: "not flagged", value: "no" },
])

const ROUNDS: readonly { label: string; value: Filters["round"] }[] = Object.freeze([
	{ label: "all", value: "" },
	{ label: "first review", value: "first" },
	{ label: "re-review", value: "resub" },
])

const WAITING: readonly { label: string; value: Filters["waiting"] }[] = Object.freeze([
	{ label: "all", value: "" },
	{ label: "7d+", value: "7d" },
	{ label: "14d+", value: "14d" },
])

const queueHref = (filters: Filters, cursor?: string | null): Route => {
	const params = queueFilterParams(filters)
	if (filters.status !== "pending") params.set("status", filters.status)
	if (filters.mine) params.set("mine", "1")
	if (cursor) params.set("cursor", cursor)
	const query = params.toString()
	return query ? `/reviews?${query}` : "/reviews"
}

/**
 * Fabricate's review queue: a "Review next" button, a search box, labelled status tabs with counts, a kind filter, week, tier and starter pickers, "claimed by me", and a table that refreshes every fifteen seconds so claims and new hand-ins show up without a reload.
 *
 * The controls show what was picked straight away, and each change builds on the last pick rather than on the filters the server last rendered: a render takes a few seconds, and in that gap a picker would otherwise snap back and a second change would undo the first. The table dims until the new rows arrive, and the background refresh waits while a change is in flight.
 *
 * Fabricate's reviewer pledge card is not here – Half Life has no pledges.
 */
export function QueueView({
	canReviewUnified,
	filters: rendered,
	queue,
}: {
	/** REVIEW_UNIFIED: show the way to T2, where website approvals are checked before they go to the unified database. */
	canReviewUnified: boolean
	filters: Filters
	queue: ReviewQueue
}) {
	const router = useRouter()
	const { filters, pending, set } = useQueueFilters(rendered, queueHref)

	useEffect(() => {
		if (pending) return
		const id = window.setInterval(() => {
			if (document.visibilityState === "visible") router.refresh()
		}, 15_000)
		return () => window.clearInterval(id)
	}, [pending, router])

	// Fabricate's "Review next": the first ship on this page nobody has claimed, in the queue's order.
	const nextShip = filters.status === "pending" ? queue.rows.find(row => !row.claimExpiresAt) : undefined
	const queueQuery = queueFilterParams(rendered).toString()
	// Pending runs oldest first, and the decided tabs newest first.
	const [backLabel, onLabel] = rendered.status === "pending" ? ["Older", "Newer"] : ["Newer", "Older"]

	// What "Save for offline" downloads: this page of the queue, the ones still to be decided. A full page load (HardLink), because the offline page runs under its own service worker.
	const offlineIds = queue.rows.filter(row => row.status === "pending").map(row => row.id)

	return (
		<>
			<PageHead
				actions={
					<>
						<HardLink className="btn btn--outline btn--sm" href="/admin/disputes">
							Disputes
						</HardLink>
						{canReviewUnified ? (
							<Link className="btn btn--outline btn--sm" href="/reviews/unified">
								T2 review
							</Link>
						) : null}
						{offlineIds.length > 0 ? (
							<HardLink className="btn btn--outline btn--sm" href={`/reviews/offline?add=${offlineIds.join(",")}`}>
								Save {offlineIds.length} for offline
							</HardLink>
						) : null}
						<HardLink className="btn btn--ghost btn--sm" href="/reviews/offline">
							Offline reviews
						</HardLink>
						{nextShip ? (
							<Link
								className="btn btn--ink btn--sm"
								href={`/reviews/${nextShip.id}${queueQuery ? `?${queueQuery}` : ""}`}
							>
								Review next
							</Link>
						) : null}
					</>
				}
				eyebrow="Ships"
				title="Review queue"
			/>
			<QueueSearch
				defaultValue={filters.q}
				label="Search ships"
				onSearch={q => set({ q })}
				placeholder="Search by project, GitHub repo, project or review link, maker, Slack name…"
				resetKey={rendered.q}
			/>
			<div className="form__actions queue-filters">
				<FilterTabs
					ariaLabel="Status"
					label="Status"
					onPick={status => set({ status })}
					options={STATUSES.map(status => ({ count: queue.counts[status] ?? 0, label: status, value: status }))}
					value={filters.status}
				/>
				<FilterTabs
					ariaLabel="Kind"
					label="Kind"
					onPick={kind => set({ kind })}
					options={KINDS.map(kind => ({ label: kind, value: kind }))}
					value={filters.kind}
				/>
				<FilterTabs
					ariaLabel="Flagged"
					label="Flags"
					onPick={flagged => set({ flagged })}
					options={FLAGGED}
					value={filters.flagged}
				/>
				<FilterTabs
					ariaLabel="Round"
					label="Round"
					onPick={round => set({ round })}
					options={ROUNDS}
					value={filters.round}
				/>
				<FilterTabs
					ariaLabel="Waiting"
					label="Waiting"
					onPick={waiting => set({ waiting })}
					options={WAITING}
					value={filters.waiting}
				/>
				<QueueFacetSelect
					all="all weeks"
					label="Week"
					onChange={value => set({ week: value === "" ? null : Number(value) })}
					options={queue.facets.weeks}
					value={filters.week === null ? "" : String(filters.week)}
				/>
				<QueueFacetSelect
					all="all tiers"
					label="Tier"
					onChange={value => set({ tier: value === "" ? null : Number(value) })}
					options={queue.facets.tiers}
					value={filters.tier === null ? "" : String(filters.tier)}
				/>
				<QueueFacetSelect
					all="all projects"
					label="Starter project"
					onChange={value => set({ starter: value })}
					options={queue.facets.starters}
					value={filters.starter}
				/>
				<label className="tabs__tab" style={{ alignItems: "center", display: "inline-flex", gap: "0.4em" }}>
					<input checked={filters.mine} onChange={e => set({ mine: e.target.checked })} type="checkbox" /> claimed by me
				</label>
			</div>
			{queue.waits && (
				<p className="hand mt-2 text-[0.85rem] text-navy-soft">
					Oldest wait <strong className="font-bold">{queue.waits.oldestDays}d</strong> · median {queue.waits.medianDays}
					d
				</p>
			)}
			<div aria-busy={pending} className="review-queue__rows">
				<Paper variant="tight">
					<ShipTable queueQuery={queueQuery} rows={queue.rows} />
				</Paper>
			</div>
			{queue.previous !== null || queue.next !== null ? (
				<nav aria-label="Pages" className="review-pager">
					{queue.previous === null ? null : (
						<Link className="btn btn--ghost btn--sm" href={queueHref(rendered, queue.previous)}>
							← {backLabel}
						</Link>
					)}
					{queue.next === null ? null : (
						<Link className="btn btn--ghost btn--sm" href={queueHref(rendered, queue.next)}>
							{onLabel} →
						</Link>
					)}
				</nav>
			) : null}
		</>
	)
}
