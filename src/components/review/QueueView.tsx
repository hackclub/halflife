"use client"

import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useOptimistic, useTransition } from "react"
import { ShipTable } from "@/components/review/ShipTable"
import { PageHead, Paper } from "@/components/review/ui"
import { HardLink } from "@/components/site/HardLink"
import { type QueueFilters, queueFilterParams } from "@/lib/review-platform/queue-filters"
import type { ReviewOption, ReviewQueue, ReviewStatus } from "@/lib/review-platform/types"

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

const queueHref = (filters: Filters, cursor?: string | null): Route => {
	const params = queueFilterParams(filters)
	if (filters.status !== "pending") params.set("status", filters.status)
	if (filters.mine) params.set("mine", "1")
	if (cursor) params.set("cursor", cursor)
	const query = params.toString()
	return query ? `/reviews?${query}` : "/reviews"
}

/** A picker over one facet: "all" plus each option with its count. */
interface FacetSelectProps {
	all: string
	label: string
	onChange(value: string): void
	options: ReviewOption[]
	value: string
}

function FacetSelect({ all, label, onChange, options, value }: FacetSelectProps) {
	return (
		<select
			aria-label={label}
			className="field__select"
			onChange={e => onChange(e.target.value)}
			style={{ width: "auto" }}
			value={value}
		>
			<option value="">{all}</option>
			{options.map(option => (
				<option key={option.value} value={option.value}>
					{option.label} ({option.count})
				</option>
			))}
		</select>
	)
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
	const [pending, startTransition] = useTransition()
	const [filters, pick] = useOptimistic(rendered)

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

	// What "Save for offline" downloads: this page of the queue, the ones still to be decided. A full page load (HardLink), because the offline page runs under its own service worker.
	const offlineIds = queue.rows.filter(row => row.status === "pending").map(row => row.id)

	const set = (patch: Partial<Filters>): void => {
		const next = { ...filters, ...patch }
		startTransition(() => {
			pick(next)
			router.push(queueHref(next))
		})
	}

	return (
		<>
			<PageHead
				actions={
					<>
						<HardLink className="btn btn--outline btn--sm" href="/review/disputes">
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
			<form
				className="mb-[var(--space-2)]"
				key={rendered.q}
				onSubmit={e => {
					e.preventDefault()
					const q = new FormData(e.currentTarget).get("q")
					set({ q: typeof q === "string" ? q.trim() : "" })
				}}
			>
				<input
					aria-label="Search ships"
					className="field__input"
					defaultValue={filters.q}
					name="q"
					placeholder="Search by project, GitHub repo, project or review link, maker, Slack name…"
					type="search"
				/>
			</form>
			<div className="form__actions queue-filters">
				<fieldset aria-label="Status" className="tabs queue-filters__group" style={{ padding: 0 }}>
					<span className="field__label">Status</span>
					{STATUSES.map(status => (
						<button
							aria-pressed={filters.status === status}
							className={filters.status === status ? "tabs__tab is-active" : "tabs__tab"}
							key={status}
							onClick={() => set({ status })}
							type="button"
						>
							{status} ({queue.counts[status] ?? 0})
						</button>
					))}
				</fieldset>
				<fieldset aria-label="Kind" className="tabs queue-filters__group" style={{ padding: 0 }}>
					<span className="field__label">Kind</span>
					{KINDS.map(kind => (
						<button
							aria-pressed={filters.kind === kind}
							className={filters.kind === kind ? "tabs__tab is-active" : "tabs__tab"}
							key={kind}
							onClick={() => set({ kind })}
							type="button"
						>
							{kind}
						</button>
					))}
				</fieldset>
				<fieldset aria-label="Flagged" className="tabs queue-filters__group" style={{ padding: 0 }}>
					<span className="field__label">Flags</span>
					{FLAGGED.map(({ label, value }) => (
						<button
							aria-pressed={filters.flagged === value}
							className={filters.flagged === value ? "tabs__tab is-active" : "tabs__tab"}
							key={label}
							onClick={() => set({ flagged: value })}
							type="button"
						>
							{label}
						</button>
					))}
				</fieldset>
				<fieldset aria-label="Round" className="tabs queue-filters__group" style={{ padding: 0 }}>
					<span className="field__label">Round</span>
					{ROUNDS.map(({ label, value }) => (
						<button
							aria-pressed={filters.round === value}
							className={filters.round === value ? "tabs__tab is-active" : "tabs__tab"}
							key={label}
							onClick={() => set({ round: value })}
							type="button"
						>
							{label}
						</button>
					))}
				</fieldset>
				<FacetSelect
					all="all weeks"
					label="Week"
					onChange={value => set({ week: value === "" ? null : Number(value) })}
					options={queue.facets.weeks}
					value={filters.week === null ? "" : String(filters.week)}
				/>
				<FacetSelect
					all="all tiers"
					label="Tier"
					onChange={value => set({ tier: value === "" ? null : Number(value) })}
					options={queue.facets.tiers}
					value={filters.tier === null ? "" : String(filters.tier)}
				/>
				<FacetSelect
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
			<div aria-busy={pending} className="review-queue__rows">
				<Paper variant="tight">
					<ShipTable queueQuery={queueQuery} rows={queue.rows} />
				</Paper>
			</div>
			{queue.previous !== null || queue.next !== null ? (
				<nav aria-label="Pages" className="review-pager">
					{queue.previous === null ? null : (
						<Link className="btn btn--ghost btn--sm" href={queueHref(rendered, queue.previous)}>
							← Newer
						</Link>
					)}
					{queue.next === null ? null : (
						<Link className="btn btn--ghost btn--sm" href={queueHref(rendered, queue.next)}>
							Older →
						</Link>
					)}
				</nav>
			) : null}
		</>
	)
}
