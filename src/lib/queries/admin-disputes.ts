import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { displayName, isEmailLike } from "@/lib/display-name"
import { Phase, type PhaseStatus, ReviewPass, ReviewResult } from "@/lib/enums"
import db from "@/lib/prisma8"
import {
	isProvisionalApproval,
	type LatestFinalReview,
	latestFinalResult,
	type ProvisionalApprovalReview,
} from "@/lib/review-state"
import { DAY_MS, parseDbTimestamp } from "@/lib/time"

/** Open disputes are the ones with no resolution; closed ones have one. */
export type DisputeState = "all" | "closed" | "open"

/** The key the decision-reviewer filter uses for a decision no Half Life account made, such as one of Ari's. */
const NO_ACCOUNT_REVIEWER = "ari"

export interface DisputeFilters {
	/** Only disputes whose last activity is strictly before this instant. */
	activityBefore?: Date
	/** Only disputes a reviewer's reply or closing action ties to this person. */
	handler?: string
	/** Only disputes opened strictly before this instant. */
	openedBefore?: Date
	phase?: Phase
	/** Only disputes whose phase is in this state now – not the state its challenged decision was made in, which may since have moved on. `not_approved` keeps every phase but the approved ones. */
	phaseStatus?: PhaseStatus | "not_approved"
	/** Matched against the project's title, its theme and the participant's names. */
	query?: string
	/** Only disputes whose challenged decision this reviewer made. */
	reviewer?: string
	/**
	 * Match the search against the participant's email and Slack ID too. Only callers who may see contact details pass
	 * this, as on the projects list: a reviewer searching for an address gets the same answer whether or not it is
	 * registered here.
	 */
	searchContactDetails?: boolean
	state: DisputeState
	/** Only the open disputes waiting on staff's reply, or only the ones waiting on the maker's. */
	waiting?: "maker" | "staff"
}

/** A reviewer the filters can pick, with how many disputes in the queue they account for. */
export interface DisputeReviewer {
	count: number
	id: string
	name: string
}

/** A reviewer who answered or closed a dispute. */
export interface DisputeHandler {
	id: string
	name: string
}

export interface DisputeList {
	/** Reviewers whose decisions were challenged, most disputes first. */
	decisionReviewers: DisputeReviewer[]
	/** Reviewers who replied to or closed a dispute, most disputes first. */
	handlers: DisputeReviewer[]
	rows: DisputeRow[]
	summary: DisputeSummary
}

/**
 * One dispute as the queue lists it. `awaitingStaff` is true while it is open and the maker has the last word – they opened it, or replied after the reviewer – so it needs an answer from staff.
 */
export interface DisputeRow {
	awaitingStaff: boolean
	createdAt: Date
	/** The reviewer whose decision the maker challenged; null for a decision with no account behind it. */
	decisionReviewerId: string | null
	decisionReviewerName: string | null
	/** The reviewers who replied in the thread or closed it, by name. */
	handlers: DisputeHandler[]
	id: string
	lastActivityAt: Date
	/** The result of the phase's newest standing final website review, which colours an in-review badge by its T1 outcome; null when it has had none. */
	latestFinalResult: ReviewResult | null
	messageCount: number
	outcome: string | null
	participant: string
	/** The participant's address, kept only so the queue can be searched by it; never drawn, as reviewers are not shown addresses. */
	participantEmail: string
	participantId: string
	/** The participant's full name as HCA sends it, for the search; blank when the stored name is an address. */
	participantName: string
	/** The participant's Slack ID, kept only so the queue can be searched by it; never drawn. */
	participantSlackId: string | null
	phase: Phase
	/** Where the phase stands now, which a dispute can outlive: an open one can sit on a phase that has since been resubmitted, sent back or approved. */
	phaseStatus: PhaseStatus
	projectTitle: string
	/** Whether the phase is `in_review` on a provisional (T1) approval awaiting T2, which the queue names beside its status. */
	provisionalApproval: boolean
	resolvedAt: Date | null
	submissionId: string
	themeLabel: string
	themeProjectId: string
}

export interface DisputeSummary {
	/** Open disputes where the maker has the last word. */
	awaitingStaff: number
	/** Closed in the last seven days. */
	closedThisWeek: number
	/** How long the longest-waiting dispute that is awaiting staff has been waiting, in ms; null when none is. */
	oldestAwaitingMs: number | null
	open: number
}

/** The waiting disputes first, longest-waiting at the top; then the closed ones, most recent closure first. */
const byQueue = (a: DisputeRow, b: DisputeRow): number => {
	if (a.resolvedAt === null && b.resolvedAt === null)
		return Number(b.awaitingStaff) - Number(a.awaitingStaff) || a.lastActivityAt.getTime() - b.lastActivityAt.getTime()
	if (a.resolvedAt === null) return -1
	if (b.resolvedAt === null) return 1
	return b.resolvedAt.getTime() - a.resolvedAt.getTime()
}

/**
 * The disputes queue: filtered and ordered for the page, plus the figures its stat row shows. The figures are for the whole queue, not the filtered view, so the counts stay put while someone narrows the list.
 *
 * Participants are named, not addressed: the queue is open to every REVIEWER, so their emails stay out of it, the way the review queue keeps them out. An address or Slack ID is only ever searched for, and only by a caller who may see contact details.
 */
export async function listDisputes(filters: DisputeFilters, now: Date = new Date()): Promise<DisputeList> {
	const found = await db.orm.public.ReviewDispute.include("messages", messages =>
		messages
			.select("authorId", "createdAt", "fromReviewer")
			.include("author", author => author.select("displayName", "id", "name")),
	)
		.include("user", user => user.select("displayName", "email", "id", "name", "slackId"))
		.include("submission", submission =>
			submission
				.select("id", "phase")
				.include("themeProject", project => project.select("id", "theme", "title", "buildStatus", "designStatus"))
				.include("reviews", reviews =>
					reviews
						.select("createdAt", "pass", "result", "reviewerId", "reviewerName")
						.include("reviewer", reviewer => reviewer.select("displayName", "id", "name")),
				),
		)
		.all()

	// A closing reviewer is stored by id alone, so the names that no message carries are looked up together.
	const closers = [...new Set(found.flatMap(dispute => (dispute.resolvedById ? [dispute.resolvedById] : [])))]
	const closerNames = new Map(
		(closers.length === 0
			? []
			: await db.orm.public.User.where(user => user.id.in(closers))
					.select("displayName", "id", "name")
					.all()
		).map(user => [user.id, displayName(user, "A reviewer")]),
	)

	// Standing final website reviews by project and phase: the T1 decisions the queue reads two ways – held approvals the way the T2 queue reads them (`waitingApprovals`), so a phase the queue holds still reads as a T1 approval in the disputes queue too, and the newest standing result, which colours an in-review badge by how the phase came to be in review.
	const projectIds = new Set(
		found.flatMap(dispute => (dispute.submission?.themeProject ? [dispute.submission.themeProject.id] : [])),
	)
	const finalReviewsByPhase = new Map<string, (LatestFinalReview & ProvisionalApprovalReview)[]>()
	if (projectIds.size > 0) {
		// Scoped to this queue's projects and live ones in the database: reading every FINAL review ever made and filtering here would load the table to use a page of it.
		const heldReviews = await db.orm.public.SubmissionReview.where({
			invalidated: false,
			pass: ReviewPass.FINAL,
		})
			.where(review => review.reviewerId.isNotNull())
			.where(review =>
				review.submission.some(submission =>
					and(
						submission.themeProjectId.in([...projectIds]),
						submission.themeProject.some(project => project.deletedAt.isNull()),
					),
				),
			)
			.select("createdAt", "invalidated", "pass", "result", "reviewerId", "unifiedApprovedAt")
			.include("submission", submission =>
				submission.select("phase", "themeProjectId").include("themeProject", project => project.select("deletedAt")),
			)
			.all()
		for (const review of heldReviews) {
			const heldSubmission = review.submission
			if (!heldSubmission || heldSubmission.themeProject?.deletedAt || !projectIds.has(heldSubmission.themeProjectId))
				continue
			const key = `${heldSubmission.themeProjectId}:${heldSubmission.phase}`
			const held = finalReviewsByPhase.get(key) ?? []
			held.push({ ...review, createdAt: parseDbTimestamp(review.createdAt) })
			finalReviewsByPhase.set(key, held)
		}
	}

	const everything: DisputeRow[] = found.flatMap(dispute => {
		const { submission, user } = dispute
		const project = submission?.themeProject
		// A dispute whose submission or project has gone is not something the queue can act on, so it is left out rather than failing the page.
		if (!submission || !project || !user) return []
		const createdAt = parseDbTimestamp(dispute.createdAt)
		const messages = dispute.messages
			.map(message => ({ at: parseDbTimestamp(message.createdAt), fromReviewer: message.fromReviewer }))
			.toSorted((a, b) => a.at.getTime() - b.at.getTime())
		const last = messages.at(-1)
		const resolvedAt = dispute.resolvedAt ? parseDbTimestamp(dispute.resolvedAt) : null
		// The decision the maker challenged: the latest final review that was not an approval, from before they opened the dispute. The dispute page reads it the same way.
		const [decided] = submission.reviews
			.map(review => ({ ...review, at: parseDbTimestamp(review.createdAt) }))
			.filter(
				review =>
					review.pass === ReviewPass.FINAL
					&& review.result !== ReviewResult.APPROVED
					&& review.at.getTime() <= createdAt.getTime(),
			)
			.toSorted((a, b) => b.at.getTime() - a.at.getTime())
		const handlerNames = new Map<string, string>()
		for (const message of dispute.messages) {
			if (!message.fromReviewer || !message.author) continue
			handlerNames.set(message.author.id, displayName(message.author, "A reviewer"))
		}
		if (dispute.resolvedById && !handlerNames.has(dispute.resolvedById))
			handlerNames.set(dispute.resolvedById, closerNames.get(dispute.resolvedById) ?? "A reviewer")
		const phaseStatus = submission.phase === Phase.DESIGN ? project.designStatus : project.buildStatus
		return [
			{
				awaitingStaff: resolvedAt === null && (last === undefined || !last.fromReviewer),
				createdAt,
				decisionReviewerId: decided?.reviewerId ?? null,
				decisionReviewerName: decided
					? (displayName(decided.reviewer) ?? (decided.reviewerId ? "A reviewer" : "Ari"))
					: null,
				handlers: [...handlerNames]
					.map(([id, name]) => ({ id, name }))
					.toSorted((a, b) => a.name.localeCompare(b.name)),
				id: dispute.id,
				lastActivityAt: last?.at ?? createdAt,
				latestFinalResult: latestFinalResult(finalReviewsByPhase.get(`${project.id}:${submission.phase}`) ?? []),
				messageCount: messages.length,
				outcome: dispute.outcome,
				participant: displayName(user) ?? "-",
				participantEmail: user.email,
				participantId: user.id,
				participantName: user.name && !isEmailLike(user.name) ? user.name.trim() : "",
				participantSlackId: user.slackId,
				phase: submission.phase,
				phaseStatus,
				projectTitle: projectDisplayTitle(project),
				provisionalApproval: isProvisionalApproval(
					phaseStatus,
					finalReviewsByPhase.get(`${project.id}:${submission.phase}`) ?? [],
				),
				resolvedAt,
				submissionId: submission.id,
				themeLabel: themeLabel(project.theme),
				themeProjectId: project.id,
			},
		]
	})

	const open = everything.filter(row => row.resolvedAt === null)
	const waiting = open.filter(row => row.awaitingStaff)
	const oldestWaiting = waiting.reduce<number | null>((oldest, row) => {
		const age = now.getTime() - row.lastActivityAt.getTime()
		return oldest === null || age > oldest ? age : oldest
	}, null)
	const summary: DisputeSummary = {
		awaitingStaff: waiting.length,
		closedThisWeek: everything.filter(
			row => row.resolvedAt !== null && row.resolvedAt.getTime() >= now.getTime() - 7 * DAY_MS,
		).length,
		oldestAwaitingMs: oldestWaiting,
		open: open.length,
	}

	const query = filters.query?.trim().toLowerCase() ?? ""
	// Everything except the two reviewer pickers, so their options hold every reviewer the other filters leave, with the disputes each one accounts for.
	const scoped = everything.filter(row => {
		if (filters.state === "open" && row.resolvedAt !== null) return false
		if (filters.state === "closed" && row.resolvedAt === null) return false
		if (filters.phase && row.phase !== filters.phase) return false
		// "Not approved" is the one option that is not a status: it keeps the phases still carrying something to answer for, which is every phase whose disputed decision has not since been settled by an approval.
		if (filters.phaseStatus === "not_approved") {
			if (row.phaseStatus === "approved") return false
		} else if (filters.phaseStatus && row.phaseStatus !== filters.phaseStatus) return false
		if (filters.activityBefore && row.lastActivityAt.getTime() >= filters.activityBefore.getTime()) return false
		if (filters.openedBefore && row.createdAt.getTime() >= filters.openedBefore.getTime()) return false
		if (filters.waiting === "staff" && !row.awaitingStaff) return false
		if (filters.waiting === "maker" && (row.resolvedAt !== null || row.awaitingStaff)) return false
		if (!query) return true
		const terms = [row.projectTitle, row.themeLabel, row.participant, row.participantName]
		// Contact details are matched only for a caller who may see them, as on the projects list.
		if (filters.searchContactDetails) terms.push(row.participantEmail, row.participantSlackId ?? "")
		return terms.some(text => text.toLowerCase().includes(query))
	})

	const decisionCounts = new Map<string, DisputeReviewer>()
	const handlerCounts = new Map<string, DisputeReviewer>()
	for (const row of scoped) {
		if (row.decisionReviewerName !== null) {
			const id = row.decisionReviewerId ?? NO_ACCOUNT_REVIEWER
			const listed = decisionCounts.get(id)
			if (listed) listed.count++
			else decisionCounts.set(id, { count: 1, id, name: row.decisionReviewerName })
		}
		for (const handler of row.handlers) {
			const listed = handlerCounts.get(handler.id)
			if (listed) listed.count++
			else handlerCounts.set(handler.id, { count: 1, id: handler.id, name: handler.name })
		}
	}
	// A picker keeps its chosen reviewer even when the other filters leave none of their disputes, so the control shows the filter rather than falling back to "Any".
	if (filters.reviewer) {
		const chosen = everything.find(
			row => row.decisionReviewerName !== null && (row.decisionReviewerId ?? NO_ACCOUNT_REVIEWER) === filters.reviewer,
		)
		if (chosen?.decisionReviewerName && !decisionCounts.has(filters.reviewer)) {
			const id = chosen.decisionReviewerId ?? NO_ACCOUNT_REVIEWER
			decisionCounts.set(id, { count: 0, id, name: chosen.decisionReviewerName })
		}
	}
	if (filters.handler) {
		const chosen = everything.flatMap(row => row.handlers).find(person => person.id === filters.handler)
		if (chosen && !handlerCounts.has(chosen.id))
			handlerCounts.set(chosen.id, { count: 0, id: chosen.id, name: chosen.name })
	}
	const byCount = (a: DisputeReviewer, b: DisputeReviewer): number => b.count - a.count || a.name.localeCompare(b.name)

	const rows = scoped
		.filter(row => {
			if (
				filters.reviewer
				&& (row.decisionReviewerName === null || (row.decisionReviewerId ?? NO_ACCOUNT_REVIEWER) !== filters.reviewer)
			)
				return false
			if (filters.handler && !row.handlers.some(handler => handler.id === filters.handler)) return false
			return true
		})
		.toSorted(byQueue)

	return {
		decisionReviewers: [...decisionCounts.values()].toSorted(byCount),
		handlers: [...handlerCounts.values()].toSorted(byCount),
		rows,
		summary,
	}
}

/** How many disputes are still open, for the overview counter. Open is the same test the queue's own summary applies: no resolution yet. */
export async function countOpenDisputes(): Promise<number> {
	const { count } = await db.orm.public.ReviewDispute.where(dispute => dispute.resolvedAt.isNull()).aggregate(a => ({
		count: a.count(),
	}))
	return count
}
