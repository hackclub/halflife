import type { Metadata } from "next"
import Link from "next/link"
import { Badge, EmptyState, Field, FilterBar, PageHeader, Panel, Select, Table, TextInput } from "@/app/components/ui"
import { formatUtcDateTime } from "@/lib/deadline"
import { Phase, ReviewPass, ReviewResult } from "@/lib/enums"
import { utcDay } from "@/lib/ledger-filters"
import { fmtInt, round1 } from "@/lib/numbers"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { listPastReviews, type PastReview } from "@/lib/queries/review-history"
import { reviewViewerFor } from "@/lib/review-platform/viewer"
import { uncheckedRoute } from "@/lib/routes"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { DAY_MS } from "@/lib/time"

export const metadata: Metadata = {
	title: "Past reviews",
}

export const dynamic = "force-dynamic"

const PATH = uncheckedRoute("/admin/reviews")
const PAGE_SIZE = 50

const PHASE_LABEL: { [_ in Phase]: string } = { BUILD: "Build", DESIGN: "Design" }

const RESULT_LABEL: { [_ in ReviewResult]: string } = {
	APPROVED: "Approved",
	REJECTED: "Rejected",
	RETURNED: "Changes requested",
}

const RESULT_TONE = { APPROVED: "success", REJECTED: "danger", RETURNED: "warning" } as const

interface Search {
	by?: SearchParamValue
	cursor?: SearchParamValue
	from?: SearchParamValue
	phase?: SearchParamValue
	project?: SearchParamValue
	q?: SearchParamValue
	result?: SearchParamValue
	reviewer?: SearchParamValue
	state?: SearchParamValue
	to?: SearchParamValue
}

/** Every review decision across the programme, including reversed ones. A single submission's own history stays on its review screen. */
export default async function AdminPastReviewsPage({ searchParams }: { searchParams: Promise<Search> }) {
	const viewer = reviewViewerFor(await requirePermissionPage(Permission.REVIEW_SUBMISSIONS))
	const search = firstValues(await searchParams)
	const toDay = utcDay(search.to)
	const phase = Object.values(Phase).find(value => value === search.phase)
	const result = Object.values(ReviewResult).find(value => value === search.result)
	const state = search.state === "standing" || search.state === "reversed" ? search.state : undefined
	const mine = search.by === "me"

	const { count, items, nextCursor } = await listPastReviews(
		{
			from: utcDay(search.from) ?? undefined,
			mine,
			phase,
			projectId: search.project || undefined,
			q: search.q,
			result,
			reviewer: search.reviewer,
			state,
			// The "to" day is inclusive, so the bound is the midnight after it.
			to: toDay ? new Date(toDay.getTime() + DAY_MS) : undefined,
		},
		{ cursor: search.cursor, limit: PAGE_SIZE },
		viewer,
	)

	const nextParams = new URLSearchParams(
		Object.entries({ ...search, cursor: nextCursor ?? undefined }).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "",
		),
	)

	return (
		<div className="hl-stack hl-page-wide">
			<PageHeader
				compact
				subtitle="Every review decision, newest first, including ones later reversed. Your own projects are left out."
				title="Past reviews"
			/>

			<Panel>
				<FilterBar footer={<span className="hl-hint">Dates and times are UTC.</span>} resetHref={PATH}>
					{search.project ? <input name="project" type="hidden" value={search.project} /> : null}
					<div className="hl-filter-group">
						<Field label="Project or maker">
							<TextInput defaultValue={search.q ?? ""} name="q" placeholder="Search by title or name" />
						</Field>
						<Field label="Reviewer">
							<TextInput
								defaultValue={search.reviewer ?? ""}
								name="reviewer"
								placeholder={viewer.seesEmail ? "Search by name or email" : "Search by name"}
							/>
						</Field>
						<Field label="Reviewed by">
							<Select defaultValue={mine ? "me" : ""} name="by">
								<option value="">Anyone</option>
								<option value="me">Only me</option>
							</Select>
						</Field>
					</div>
					<div className="hl-filter-group">
						<Field label="Decision">
							<Select defaultValue={result ?? ""} name="result">
								<option value="">Any decision</option>
								{Object.values(ReviewResult).map(value => (
									<option key={value} value={value}>
										{RESULT_LABEL[value]}
									</option>
								))}
							</Select>
						</Field>
						<Field label="Phase">
							<Select defaultValue={phase ?? ""} name="phase">
								<option value="">Any phase</option>
								{Object.values(Phase).map(value => (
									<option key={value} value={value}>
										{PHASE_LABEL[value]}
									</option>
								))}
							</Select>
						</Field>
						<Field label="Status">
							<Select defaultValue={state ?? ""} name="state">
								<option value="">Standing or reversed</option>
								<option value="standing">Standing</option>
								<option value="reversed">Reversed</option>
							</Select>
						</Field>
					</div>
					<div className="hl-filter-group">
						<Field label="From">
							<TextInput defaultValue={search.from ?? ""} name="from" type="date" />
						</Field>
						<Field label="To">
							<TextInput defaultValue={search.to ?? ""} name="to" type="date" />
						</Field>
					</div>
				</FilterBar>
			</Panel>

			<Panel title={`${fmtInt(count)} ${count === 1 ? "review" : "reviews"}`}>
				{items.length === 0 ? (
					<EmptyState>No past reviews match these filters.</EmptyState>
				) : (
					<Table className="hl-table--roomy" head={["Reviewed", "Project", "Decision", "Reviewer", "Notes"]}>
						{items.map(review => (
							<PastReviewRow key={review.id} review={review} />
						))}
					</Table>
				)}
				{nextCursor ? (
					<p>
						<Link href={uncheckedRoute(`${PATH}?${nextParams.toString()}`)}>Next page</Link>
					</p>
				) : null}
			</Panel>
		</div>
	)
}

function PastReviewRow({ review }: { review: PastReview }) {
	const figures = [
		review.approvedHours === null ? null : `${round1(review.approvedHours)}h`,
		review.tier === null ? null : `Tier ${review.tier}`,
		review.grantUsd === null ? null : `$${review.grantUsd}`,
	].filter(Boolean)
	return (
		<tr>
			<td className="hl-mono">{formatUtcDateTime(review.createdAt)}</td>
			<td>
				{/* The review screen is outside the console, so it takes a full load like the sidebar's own link to it. */}
				<a className="hl-entity-name" href={`/reviews/${review.submissionId}`}>
					{review.project.title}
				</a>
				<div className="hl-hint">
					{PHASE_LABEL[review.phase]} · {review.project.theme} · {review.maker.name}
				</div>
			</td>
			<td>
				<Badge tone={RESULT_TONE[review.result]}>{RESULT_LABEL[review.result]}</Badge>
				{review.pass === ReviewPass.FIRST ? <div className="hl-hint">First pass</div> : null}
				{review.awaitingT2 ? <div className="hl-hint">Waiting for T2, maker not told yet</div> : null}
				{review.state === "reversed" ? (
					<div className="hl-hint">
						Reversed{review.reversedAt ? ` ${formatUtcDateTime(review.reversedAt)}` : ""}
						{review.voidReason ? `, voided: ${review.voidReason}` : ""}
					</div>
				) : null}
				{review.result === ReviewResult.APPROVED && figures.length > 0 ? (
					<div className="hl-hint">{figures.join(" · ")}</div>
				) : null}
			</td>
			<td>{review.reviewerName}</td>
			<td>
				<details>
					<summary className="cursor-pointer">Read notes</summary>
					<div className="hl-stack hl-stack--tight whitespace-pre-wrap">
						<Note label="Message to the maker" text={review.feedback} />
						<Note label="Internal note" text={review.internalNote} />
						<Note label="Why hours were cut" text={review.deflationReason} />
						<Note label="Technical features" text={review.technicalFeatures} />
					</div>
				</details>
			</td>
		</tr>
	)
}

function Note({ label, text }: { label: string; text: string | null }) {
	if (!text) return null
	return (
		<div>
			<b>{label}</b>
			<div>{text}</div>
		</div>
	)
}
