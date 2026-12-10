import type { Metadata, Route } from "next"
import Link from "next/link"
import {
	Badge,
	type BadgeTone,
	Button,
	EmptyState,
	Field,
	FilterBar,
	PageHeader,
	Panel,
	Select,
	Stat,
	Table,
	TextInput,
} from "@/app/components/ui"
import { IconSearch } from "@/app/components/ui/icons"
import { formatUtcDateTime } from "@/lib/deadline"
import { Phase, PhaseStatus } from "@/lib/enums"
import { fmtInt } from "@/lib/numbers"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasRole, Permission, Role } from "@/lib/permissions"
import { type DisputeReviewer, type DisputeRow, type DisputeState, listDisputes } from "@/lib/queries/admin-disputes"
import { requestTime } from "@/lib/request-time"
import { DISPUTE_PHASE_STATUS_TEXT, disputePhaseStatusBadgeTone, disputePhaseStatusText } from "@/lib/review-state"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { DAY_MS } from "@/lib/time"

export const metadata: Metadata = {
	title: "Disputes",
}

export const dynamic = "force-dynamic"

interface Search {
	activityBefore?: SearchParamValue
	handler?: SearchParamValue
	openedBefore?: SearchParamValue
	phase?: SearchParamValue
	phaseStatus?: SearchParamValue
	q?: SearchParamValue
	reviewer?: SearchParamValue
	state?: SearchParamValue
	status?: SearchParamValue
}

interface Props {
	searchParams: Promise<Search>
}

const STATES: readonly DisputeState[] = ["open", "closed", "all"]

const STATE_LABEL: { [_ in DisputeState]: string } = {
	all: "All disputes",
	closed: "Closed",
	open: "Open",
}

const PHASE_LABEL: { [_ in Phase]: string } = {
	BUILD: "Build",
	DESIGN: "Design",
}

/** A wait in the coarsest unit that still reads: minutes, hours, then days. */
const ago = (ms: number): string => {
	if (ms < 60 * 60 * 1000) return `${Math.max(0, Math.round(ms / 60_000))}m`
	if (ms < DAY_MS) return `${(ms / (60 * 60 * 1000)).toFixed(1)}h`
	return `${(ms / DAY_MS).toFixed(1)}d`
}

/** A moment from a URL parameter, or undefined when the parameter is missing or is not a date. */
const momentOf = (value: SearchParamValue): Date | undefined => {
	if (typeof value !== "string") return undefined
	const ms = Date.parse(value)
	return Number.isNaN(ms) ? undefined : new Date(ms)
}

/**
 * The status a row's badge names, and the queue it narrows to when clicked: closed with its outcome, awaiting the staff reply, or awaiting the maker.
 */
function statusOf(row: DisputeRow): { label: string; tone: BadgeTone; waiting: "maker" | "staff" | null } {
	if (row.resolvedAt !== null)
		return { label: row.outcome ? `Closed · ${row.outcome.toLowerCase()}` : "Closed", tone: "muted", waiting: null }
	if (row.awaitingStaff) return { label: "Awaiting you", tone: "warning", waiting: "staff" }
	return { label: "Awaiting maker", tone: "info", waiting: "maker" }
}

/**
 * The disputes queue: every maker's challenge to a review decision, waiting ones first. The filters take the state, the phase, where the phase stands now, the reviewer behind the challenged decision, the reviewer who answered it and a search over the project and the participant, and the figures above count the whole queue so they do not move as the list is narrowed.
 */
export default async function AdminDisputesPage({ searchParams }: Props) {
	const { roles, user } = await requirePermissionPage(Permission.REVIEW_SUBMISSIONS)
	const search = firstValues(await searchParams)
	const state: DisputeState = STATES.find(value => value === search.state) ?? "open"
	const phase = Object.values(Phase).find(value => value === search.phase)
	const phaseStatus =
		search.phaseStatus === "not_approved"
			? "not_approved"
			: Object.values(PhaseStatus).find(value => value === search.phaseStatus)
	const query = search.q?.trim() || undefined
	const statusFilter = search.status === "staff" || search.status === "maker" ? search.status : undefined
	const reviewer = search.reviewer?.trim() || undefined
	const handler = search.handler?.trim() || undefined
	// A cell's time, as a moment: the queue narrows to what was last touched, or opened, before it.
	const activityBefore = momentOf(search.activityBefore)
	const openedBefore = momentOf(search.openedBefore)

	// The queue's address with these filters, keeping the others: a badge changes the state and the status, and the search, the phase and the reviewer pickers stay.
	const queueHref = (overrides: { [_: string]: string | undefined }): Route => {
		const params = new URLSearchParams()
		const merged: { [_: string]: string | undefined } = {
			activityBefore: activityBefore?.toISOString(),
			handler,
			openedBefore: openedBefore?.toISOString(),
			phase,
			phaseStatus,
			q: query,
			reviewer,
			state,
			status: statusFilter,
			...overrides,
		}
		for (const [key, value] of Object.entries(merged)) if (value) params.set(key, value)
		const text = params.toString()
		return text ? `/admin/disputes?${text}` : "/admin/disputes"
	}

	/** Whether a row's badge is the queue the page is narrowed to, so its link can show it as active. */
	const isActive = (badge: { waiting: "maker" | "staff" | null }): boolean =>
		badge.waiting === null ? state === "closed" : badge.waiting === statusFilter

	// Contact details are searched only for the callers who may see them elsewhere, as on the projects list.
	const canSearchContacts = hasRole(roles, Role.ADMIN) || hasRole(roles, Role.AUDITOR)
	const now = await requestTime()
	const { decisionReviewers, handlers, rows, summary } = await listDisputes(
		{
			activityBefore,
			handler,
			openedBefore,
			phase,
			phaseStatus,
			query,
			reviewer,
			searchContactDetails: canSearchContacts,
			state,
			waiting: statusFilter,
		},
		now,
	)

	/** The reviewer picker's options: anyone already in the queue, with the current user as an easy "only me" pick. */
	const personOptions = (people: DisputeReviewer[], anyLabel: string) => {
		const mine = people.find(person => person.id === user.id)?.count
		return (
			<>
				<option value="">{anyLabel}</option>
				<option value={user.id}>Only me{mine === undefined ? "" : ` (${mine})`}</option>
				{people
					.filter(person => person.id !== user.id)
					.map(person => (
						<option key={person.id} value={person.id}>
							{person.name} ({person.count})
						</option>
					))}
			</>
		)
	}

	return (
		<div className="hl-stack hl-page-wide">
			<PageHeader
				compact
				subtitle="Makers' challenges to review decisions. Waiting ones come first, the longest-waiting at the top."
				title="Disputes"
			/>

			<div className="hl-row">
				<Stat label="Open" value={fmtInt(summary.open)} />
				<Stat label="Awaiting you" value={fmtInt(summary.awaitingStaff)} />
				<Stat label="Longest waiting" value={summary.oldestAwaitingMs === null ? "-" : ago(summary.oldestAwaitingMs)} />
				<Stat label="Closed, last 7 days" value={fmtInt(summary.closedThisWeek)} />
			</div>

			<Panel>
				<FilterBar
					footer={
						<span className="hl-hint">
							Open shows every dispute still waiting on a decision. Phase status is where the phase stands now, which a
							dispute can outlive: its decision may since have been resubmitted, sent back or approved. Not approved
							keeps the ones that have not been settled by an approval. A phase with an approval held for T2 still reads
							in review · T1 approval, a standing rejection in review · T1 rejection, and a fresh hand-in after a return
							in review · resubmitted.
						</span>
					}
					leading={
						<div className="hl-filters__search">
							<TextInput
								aria-label="Search disputes"
								defaultValue={query ?? ""}
								name="q"
								placeholder={canSearchContacts ? "Project, participant, email or Slack ID" : "Project or participant"}
							/>
							<Button type="submit">
								<IconSearch /> Search
							</Button>
						</div>
					}
					resetHref="/admin/disputes"
				>
					<div className="hl-filter-group">
						<Field label="State">
							<Select defaultValue={state} name="state">
								{STATES.map(value => (
									<option key={value} value={value}>
										{STATE_LABEL[value]}
									</option>
								))}
							</Select>
						</Field>
						<Field label="Dispute">
							<Select defaultValue={statusFilter ?? ""} name="status">
								<option value="">Any dispute</option>
								<option value="staff">Awaiting you</option>
								<option value="maker">Awaiting maker</option>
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
						<Field label="Phase status">
							<Select defaultValue={phaseStatus ?? ""} name="phaseStatus">
								<option value="">Any phase status</option>
								<option value="not_approved">Not approved</option>
								{Object.values(PhaseStatus).map(value => (
									<option key={value} value={value}>
										{DISPUTE_PHASE_STATUS_TEXT[value]}
									</option>
								))}
							</Select>
						</Field>
						<Field label="Decision by">
							<Select defaultValue={reviewer ?? ""} name="reviewer">
								{personOptions(decisionReviewers, "Any reviewer")}
							</Select>
						</Field>
						<Field label="Handled by">
							<Select defaultValue={handler ?? ""} name="handler">
								{personOptions(handlers, "Any reviewer")}
							</Select>
						</Field>
					</div>
				</FilterBar>
			</Panel>

			<Panel title={`${STATE_LABEL[state]} · ${fmtInt(rows.length)}`}>
				{activityBefore || openedBefore ? (
					<p className="hl-hint">
						{activityBefore ? (
							<>
								Last activity before {formatUtcDateTime(activityBefore)}.{" "}
								<Link href={queueHref({ activityBefore: undefined })}>Show all activity</Link>
							</>
						) : null}
						{activityBefore && openedBefore ? " " : null}
						{openedBefore ? (
							<>
								Opened before {formatUtcDateTime(openedBefore)}.{" "}
								<Link href={queueHref({ openedBefore: undefined })}>Show all dates</Link>
							</>
						) : null}
					</p>
				) : null}
				{rows.length === 0 ? (
					<EmptyState>
						{query || phase || phaseStatus || reviewer || handler
							? "No disputes match these filters."
							: state === "open"
								? "Nothing is waiting on a decision."
								: "No disputes here yet."}
					</EmptyState>
				) : (
					<Table
						className="hl-table--roomy"
						head={["Project", "Participant", "Phase", "Reviewers", "Dispute", "Last activity", "Opened"]}
					>
						{rows.map(row => {
							const status = statusOf(row)
							return (
								<tr key={row.id}>
									<td>
										<Link href={`/admin/disputes/${row.submissionId}`}>{row.projectTitle}</Link>
										<div className="hl-hint">{row.themeLabel}</div>
									</td>
									<td>
										<Link href={`/u/${row.participantId}`}>{row.participant}</Link>
									</td>
									<td>
										{PHASE_LABEL[row.phase]}
										<div>
											<Link
												aria-current={phaseStatus === row.phaseStatus ? "true" : undefined}
												href={queueHref({ phaseStatus: row.phaseStatus })}
												title={`Show only disputes whose phase is ${disputePhaseStatusText(row.phaseStatus, row.provisionalApproval, row.latestFinalResult)}`}
											>
												<Badge
													tone={disputePhaseStatusBadgeTone(
														row.phaseStatus,
														row.provisionalApproval,
														row.latestFinalResult,
													)}
												>
													{disputePhaseStatusText(row.phaseStatus, row.provisionalApproval, row.latestFinalResult)}
												</Badge>
											</Link>
										</div>
									</td>
									<td>
										{row.decisionReviewerName ?? "-"}
										{row.handlers.length > 0 ? (
											<div className="hl-hint">Handled by {row.handlers.map(person => person.name).join(", ")}</div>
										) : null}
									</td>
									<td>
										<Link
											aria-current={isActive(status) ? "true" : undefined}
											href={
												status.waiting
													? queueHref({ state: "open", status: status.waiting })
													: queueHref({ state: "closed", status: undefined })
											}
											title={
												status.waiting === "staff"
													? "Show only disputes awaiting you"
													: status.waiting === "maker"
														? "Show only disputes awaiting the maker"
														: "Show only closed disputes"
											}
										>
											<Badge tone={status.tone}>{status.label}</Badge>
										</Link>
									</td>
									<td className="hl-mono">
										<Link
											href={queueHref({ activityBefore: row.lastActivityAt.toISOString() })}
											title="Show only disputes last touched before this one"
										>
											{ago(now.getTime() - row.lastActivityAt.getTime())} ago
											<div className="hl-hint">
												{fmtInt(row.messageCount)} {row.messageCount === 1 ? "reply" : "replies"}
											</div>
										</Link>
									</td>
									<td className="hl-mono">
										<Link
											href={queueHref({ openedBefore: row.createdAt.toISOString() })}
											title="Show only disputes opened before this one"
										>
											{formatUtcDateTime(row.createdAt)}
										</Link>
									</td>
								</tr>
							)
						})}
					</Table>
				)}
			</Panel>
		</div>
	)
}
