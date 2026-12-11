"use client"

import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Fragment } from "react"
import { ageTone } from "@/components/review/format"
import { FilterTabs, QueueFacetSelect, QueueSearch } from "@/components/review/QueueControls"
import { UnifiedNoteTag } from "@/components/review/UnifiedNotes"
import { PageHead, Paper, StatusTag, TierTag } from "@/components/review/ui"
import { useQueueFilters } from "@/components/review/useQueueFilters"
import type { UnifiedFilters, UnifiedList, UnifiedRow, UnifiedStatus } from "@/lib/review-platform/types"

const STATUSES: readonly UnifiedStatus[] = Object.freeze(["waiting", "sent"])
const KINDS: readonly { label: string; value: UnifiedFilters["kind"] }[] = Object.freeze([
	{ label: "all", value: "" },
	{ label: "design", value: "design" },
	{ label: "build", value: "build" },
])

const listHref = (filters: UnifiedFilters): Route => {
	const params = new URLSearchParams()
	if (filters.status !== "waiting") params.set("status", filters.status)
	if (filters.kind) params.set("kind", filters.kind)
	if (filters.reviewer) params.set("reviewer", filters.reviewer)
	if (filters.sender) params.set("sender", filters.sender)
	if (filters.q) params.set("q", filters.q)
	const query = params.toString()
	return query ? `/reviews/unified?${query}` : "/reviews/unified"
}

/** A row's review page, carrying the filters that narrow the queue it walks (status and sender don't: it only walks waiting rows). */
const reviewHref = (
	id: string,
	filters: UnifiedFilters,
): Route<`/reviews/unified/${string}` | `/reviews/unified/${string}?${string}`> => {
	const params = new URLSearchParams()
	if (filters.kind) params.set("kind", filters.kind)
	if (filters.reviewer) params.set("reviewer", filters.reviewer)
	if (filters.q) params.set("q", filters.q)
	const query = params.toString()
	return query ? `/reviews/unified/${id}?${query}` : `/reviews/unified/${id}`
}

/** T2's dashboard, laid out like the review queue: status tabs with counts, a kind filter, reviewer and sender pickers, a search box, and the table. */
export function UnifiedQueueView({ filters: rendered, list }: { filters: UnifiedFilters; list: UnifiedList }) {
	const { filters, pending, set } = useQueueFilters(rendered, listHref, next => {
		if (next.status !== "sent") next.sender = ""
		return next
	})

	const first = rendered.status === "waiting" ? list.rows[0] : undefined
	const href = (id: string) => reviewHref(id, rendered)

	return (
		<>
			<PageHead
				actions={
					first ? (
						<Link className="btn btn--ink btn--sm" href={href(first.id)}>
							Review next
						</Link>
					) : null
				}
				eyebrow={
					<>
						<Link href="/reviews">←</Link> · Unified
					</>
				}
				title="T2 review"
			/>
			<QueueSearch
				defaultValue={filters.q}
				label="Search approvals"
				onSearch={q => set({ q })}
				placeholder="Search by project, maker or reviewer…"
				resetKey={rendered.q}
			/>
			<div className="form__actions queue-filters">
				<FilterTabs
					ariaLabel="Status"
					label="Status"
					onPick={status => set({ status })}
					options={STATUSES.map(status => ({ count: list.counts[status], label: status, value: status }))}
					value={filters.status}
				/>
				<FilterTabs ariaLabel="Kind" label="Kind" onPick={kind => set({ kind })} options={KINDS} value={filters.kind} />
				<QueueFacetSelect
					all="all reviewers"
					label="Reviewer"
					onChange={reviewer => set({ reviewer })}
					options={list.reviewers}
					value={filters.reviewer}
				/>
				{filters.status === "sent" ? (
					<QueueFacetSelect
						all="sent by anyone"
						label="Sent by"
						onChange={sender => set({ sender })}
						options={list.senders}
						value={filters.sender}
					/>
				) : null}
			</div>
			<div aria-busy={pending} className="review-queue__rows">
				<Paper variant="tight">
					{list.rows.length === 0 ? (
						<p className="field__hint">
							{rendered.status === "waiting"
								? "Nothing is waiting for T2 here. Website approvals show up once they’re approved, except your own projects."
								: "Nothing here."}
						</p>
					) : (
						<UnifiedTable filters={rendered} rows={list.rows} sent={rendered.status === "sent"} />
					)}
				</Paper>
			</div>
		</>
	)
}

/** The approvals as a table, each row opening its T2 screen. */
function UnifiedTable({ filters, rows, sent }: { filters: UnifiedFilters; rows: UnifiedRow[]; sent: boolean }) {
	const router = useRouter()
	const href = (id: string) => reviewHref(id, filters)
	return (
		<div className="table-wrap">
			<table className="table">
				<thead>
					<tr>
						<th>Project</th>
						<th>Tier</th>
						<th>Maker</th>
						<th>Reviewer</th>
						<th>Approved</th>
						{sent ? <th>Sent</th> : null}
					</tr>
				</thead>
				<tbody>
					{rows.map(row => (
						<tr
							className="table__row--link"
							key={row.id}
							onClick={e => {
								if (!(e.target instanceof Element && e.target.closest("a"))) router.push(href(row.id))
							}}
						>
							<td>
								<Link href={href(row.id)}>
									<StatusTag status={row.kind} /> {row.projectName}
									{row.noteKinds.map(kind => (
										<Fragment key={kind}>
											{" "}
											<UnifiedNoteTag kind={kind} />
										</Fragment>
									))}
								</Link>
							</td>
							<td>
								<TierTag tier={row.tier} />
							</td>
							<td>{row.makerName}</td>
							<td>{row.reviewerName}</td>
							<td className="nowrap">
								{row.approvedAt}
								{row.sentAt === null ? <span className={`tone-${ageTone(row.ageDays)}`}> ({row.ageDays}d)</span> : null}
							</td>
							{sent ? (
								<td className="nowrap">
									{row.sentAt} · {row.sentBy}
								</td>
							) : null}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}
