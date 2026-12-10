"use client"

import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Fragment, useOptimistic, useTransition } from "react"
import { ageTone } from "@/components/review/format"
import { UnifiedNoteTag } from "@/components/review/UnifiedNotes"
import { PageHead, Paper, StatusTag, TierTag } from "@/components/review/ui"
import type { ReviewOption, UnifiedFilters, UnifiedList, UnifiedRow, UnifiedStatus } from "@/lib/review-platform/types"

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

function OptionSelect({
	all,
	label,
	onChange,
	options,
	value,
}: {
	all: string
	label: string
	onChange(value: string): void
	options: ReviewOption[]
	value: string
}) {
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

/** T2's dashboard, laid out like the review queue: status tabs with counts, a kind filter, reviewer and sender pickers, a search box, and the table. */
export function UnifiedQueueView({ filters: rendered, list }: { filters: UnifiedFilters; list: UnifiedList }) {
	const router = useRouter()
	const [pending, startTransition] = useTransition()
	const [filters, pick] = useOptimistic(rendered)

	const set = (patch: Partial<UnifiedFilters>): void => {
		const next = { ...filters, ...patch }
		if (next.status !== "sent") next.sender = ""
		startTransition(() => {
			pick(next)
			router.push(listHref(next))
		})
	}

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
					aria-label="Search approvals"
					className="field__input"
					defaultValue={filters.q}
					name="q"
					placeholder="Search by project, maker or reviewer…"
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
							{status} ({list.counts[status]})
						</button>
					))}
				</fieldset>
				<fieldset aria-label="Kind" className="tabs queue-filters__group" style={{ padding: 0 }}>
					<span className="field__label">Kind</span>
					{KINDS.map(({ label, value }) => (
						<button
							aria-pressed={filters.kind === value}
							className={filters.kind === value ? "tabs__tab is-active" : "tabs__tab"}
							key={label}
							onClick={() => set({ kind: value })}
							type="button"
						>
							{label}
						</button>
					))}
				</fieldset>
				<OptionSelect
					all="all reviewers"
					label="Reviewer"
					onChange={reviewer => set({ reviewer })}
					options={list.reviewers}
					value={filters.reviewer}
				/>
				{filters.status === "sent" ? (
					<OptionSelect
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
