import "server-only"
import { after } from "next/server"
import { getAirtableConfig } from "@/lib/airtable/client"
import { deflationFor, numberCell } from "@/lib/airtable/deflation"
import { columnExists } from "@/lib/airtable/field-probe"
import { syncReviewDecisionToYsws } from "@/lib/airtable/review-decision"
import { fieldKey, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { yswsFieldsFor } from "@/lib/airtable/submission-fields"
import { lastRecordId, recordIdsFromSyncEvents } from "@/lib/airtable/sync"
import {
	hoursCell,
	isUnifiedFieldKey,
	MAX_SCREENSHOTS,
	parseUnifiedOverrides,
	playableUrlMissing,
	UNIFIED_EDITABLE,
	type UnifiedFieldValues,
	type UnifiedOverrides,
	unifiedCell,
} from "@/lib/airtable/unified-overrides"
import { readUnifiedSubmitted, updateYswsRecord } from "@/lib/airtable/ysws"
import { hasBuildFailureWriteup, projectDisplayTitle } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, PhaseStatus, ReviewPass, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { round2 } from "@/lib/money"
import { notifyApprovalSentOn } from "@/lib/notifications"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { readmeImageUrls } from "@/lib/repo-checks"
import { applyHeldApproval } from "@/lib/review-apply"
import { composeJustification, signedJustification } from "@/lib/review-platform/justification"
import { getReviewDetail } from "@/lib/review-platform/queries"
import type {
	ReviewOption,
	ReviewViewer,
	UnifiedFilters,
	UnifiedList,
	UnifiedReviewDetail,
	UnifiedRow,
} from "@/lib/review-platform/types"
import { openNoteKinds, unifiedNotesFor } from "@/lib/review-platform/unified-notes"
import { publishReviewDecision } from "@/lib/review-publish"
import { getSlackUserName } from "@/lib/site/slack"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * T2: the admin's look at a website approval before it goes to the unified database – Fabricate's `Admin::UnifiedReviewsController` and `AirtableFieldMapper`, on Half Life's row.
 *
 * A website approval is decided at T1 and applied here: the phase moves to `approved`, the frozen hours, coins and grant land, and the row is written to the YSWS base. Nothing sends it on until an admin has checked the fields the unified database receives – who the maker is, where to ship to, the hours and the justification – corrected any of them, and approved it here, which writes the row's `Approved` status and ticks `Automation - Submit to Unified YSWS`. Grant cards wait on the row reaching the unified database (see `readUnifiedSubmitted`), so this is also the step a funded design waits on.
 *
 * Ari's decisions are not part of it: Ari has its own second pass, and those rows are still sent on by hand in the base.
 */

const SHORT_DATE: Intl.DateTimeFormatOptions = Object.freeze({
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	month: "short",
	year: "numeric",
})

const shortStamp = (at: string): string => parseDbTimestamp(at).toLocaleString("en-US", SHORT_DATE)

interface Waiting {
	createdAt: string
	/** True for an approval the console held for T2: the phase is still `in_review` and nothing has been paid yet. */
	held: boolean
	id: string
	phase: Phase
	reviewerId: string | null
	themeProjectId: string
	userId: string
}

/**
 * Website approvals still standing that have not reached the unified database, oldest first.
 *
 * A website approval is one with a Half Life reviewer: Ari's carry none. One whose phase has since left `approved` – an un-approval, or a reversal still settling – is not waiting for anything.
 */
async function waitingApprovals(): Promise<Waiting[]> {
	const reviews = await db.orm.public.SubmissionReview.where({
		invalidated: false,
		pass: ReviewPass.FINAL,
		result: ReviewResult.APPROVED,
	})
		.where(review => review.reviewerId.isNotNull())
		.where(review => review.unifiedApprovedAt.isNull())
		.select("createdAt", "id", "reviewerId")
		.include("submission", submission =>
			submission
				.select("phase", "themeProjectId")
				.include("themeProject", project => project.select("buildStatus", "deletedAt", "designStatus", "userId")),
		)
		.orderBy(review => review.createdAt.asc())
		.all()
	const waiting: Waiting[] = []
	for (const review of reviews) {
		const project = review.submission?.themeProject
		if (!review.submission || !project || project.deletedAt) continue
		const status = statusFor(project, review.submission.phase)
		// An approval the console made waits here as `in_review` until an admin applies it (see `applyHeldApproval`). One made before the hold existed is already `approved`; both are sent from here.
		if (status !== PhaseStatus.approved && status !== PhaseStatus.in_review) continue
		waiting.push({
			createdAt: review.createdAt,
			held: status === PhaseStatus.in_review,
			id: review.id,
			phase: review.submission.phase,
			reviewerId: review.reviewerId,
			themeProjectId: review.submission.themeProjectId,
			userId: project.userId,
		})
	}
	return waiting
}

/**
 * Mark the approvals whose rows already reached the unified database – ticked by hand in the base, or before T2 existed – so they leave the queue. Fabricate's `UnifiedSubmissionSyncJob`, run when the queue is read rather than on a timer.
 *
 * `unifiedApprovedById` stays null for these: nobody approved them at T2. An unreadable base settles nothing, so a bad day leaves the queue longer rather than shorter.
 */
async function settleAlreadySent(waiting: readonly Waiting[]): Promise<Set<string>> {
	if (waiting.length === 0) return new Set()
	const projectIds = [...new Set(waiting.map(item => item.themeProjectId))]
	const events = await db.orm.public.AuditLog.where({ action: "AIRTABLE_SYNC_SUCCESS" })
		.where(entry => entry.targetId.in(projectIds))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const recordIds = recordIdsFromSyncEvents(events)
	const recordOf = (item: Waiting): string | undefined => recordIds.get(`${item.themeProjectId}:${item.phase}`)
	const submitted = await readUnifiedSubmitted(
		waiting.map(recordOf).filter((id): id is string => typeof id === "string"),
	)
	if (!submitted) return new Set()
	const settled = waiting.filter(item => {
		// A held approval has not been applied, so finding its row already in the base (ticked by hand, say) must not retire it: an admin still has to apply it here, and T2 is the only place that pays it.
		if (item.held) return false
		const recordId = recordOf(item)
		return recordId !== undefined && submitted.has(recordId)
	})
	if (settled.length > 0) {
		// One at a time, so only the read that stamps a row tells its maker: sent on by hand in the base is still sent on.
		const stamped: string[] = []
		for (const item of settled) {
			const count = await db.orm.public.SubmissionReview.where({ id: item.id })
				.where(review => review.unifiedApprovedAt.isNull())
				.updateAndCount({ unifiedApprovedAt: formatDbTimestamp(new Date()) })
			if (count > 0) stamped.push(item.id)
		}
		await notifyApprovalSentOn(stamped)
	}
	return new Set(settled.map(item => item.id))
}

/** What waits for this admin at T2: nobody checks their own project. */
export async function unifiedQueue(viewerId: string): Promise<string[]> {
	const waiting = await waitingApprovals()
	const sent = await settleAlreadySent(waiting)
	return waiting.filter(item => !sent.has(item.id) && item.userId !== viewerId).map(item => item.id)
}

/** When the review page last settled the queue in the background, so prefetches and quick clicks through don't each read the base. */
let lastBackgroundSettle = 0
const BACKGROUND_SETTLE_MS = 60_000

/**
 * The queue as the review page needs it, for its position and next link, read from the database alone.
 *
 * Settling against the base reads Airtable for every waiting row, which took the page seconds; it runs after the response instead, at most once a minute, and the dashboard still settles before it lists.
 */
async function unifiedQueueFast(viewerId: string, filters: UnifiedQueueFilters): Promise<string[]> {
	const waiting = await waitingApprovals()
	if (Date.now() - lastBackgroundSettle > BACKGROUND_SETTLE_MS) {
		lastBackgroundSettle = Date.now()
		after(async () => {
			try {
				await settleAlreadySent(waiting)
			} catch (err) {
				console.error("[unified] background settle failed:", err)
			}
		})
	}
	const mine = waiting.filter(
		item =>
			item.userId !== viewerId
			&& (!filters.reviewer || item.reviewerId === filters.reviewer)
			&& (!filters.kind || (item.phase === Phase.DESIGN ? "design" : "build") === filters.kind),
	)
	const q = filters.q.trim().toLowerCase()
	if (!q || mine.length === 0) return mine.map(item => item.id)
	const named = await db.orm.public.SubmissionReview.where(review => review.id.in(mine.map(item => item.id)))
		.select("id", "reviewerName")
		.include("reviewer", reviewer => reviewer.select("displayName", "name"))
		.include("submission", handIn =>
			handIn.include("themeProject", owned => owned.include("user", user => user.select("displayName", "name"))),
		)
		.all()
	const matches = new Set(
		named
			.filter(review => {
				const project = review.submission?.themeProject
				if (!project) return false
				return [
					projectDisplayTitle(project),
					displayName(project.user, "A maker"),
					displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
				].some(text => text.toLowerCase().includes(q))
			})
			.map(review => review.id),
	)
	return mine.filter(item => matches.has(item.id)).map(item => item.id)
}

/** The dashboard's filters a review page carries, so Skip, approve and the position walk only the rows the admin narrowed to. */
export type UnifiedQueueFilters = Pick<UnifiedFilters, "kind" | "q" | "reviewer">

/** How many sent approvals the dashboard's sent tab lists, newest first. */
const SENT_LIMIT = 300

const DAY_MS = 24 * 60 * 60 * 1000

/** Website approvals that reached the unified database. */
const sentScope = () =>
	db.orm.public.SubmissionReview.where({
		invalidated: false,
		pass: ReviewPass.FINAL,
		result: ReviewResult.APPROVED,
	})
		.where(review => review.reviewerId.isNotNull())
		.where(review => review.unifiedApprovedAt.isNotNull())

/** Each option once, with how many rows carry it, most first. */
function optionsOf(values: readonly { label: string; value: string }[], chosen: string): ReviewOption[] {
	const counts = new Map<string, ReviewOption>()
	for (const { label, value } of values) {
		const option = counts.get(value)
		if (option) option.count++
		else counts.set(value, { count: 1, label, value })
	}
	if (chosen && !counts.has(chosen)) counts.set(chosen, { count: 0, label: "(none on this tab)", value: chosen })
	return [...counts.values()].toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** The T2 dashboard: the approvals waiting for this admin in queue order, or the latest sent, narrowed by the filters. */
export async function listUnified(viewerId: string, filters: UnifiedFilters): Promise<UnifiedList> {
	const [waitingIds, sentCount] = await Promise.all([
		unifiedQueue(viewerId),
		sentScope().aggregate(a => ({ count: a.count() })),
	])
	const ids =
		filters.status === "waiting"
			? waitingIds
			: (
					await sentScope()
						.orderBy(review => review.unifiedApprovedAt.desc())
						.select("id")
						.limit(SENT_LIMIT)
						.all()
				).map(review => review.id)
	const reviews =
		ids.length === 0
			? []
			: await db.orm.public.SubmissionReview.where(review => review.id.in(ids))
					.select(
						"createdAt",
						"frozenTier",
						"id",
						"reviewerId",
						"reviewerName",
						"tierOverride",
						"unifiedApprovedAt",
						"unifiedApprovedById",
					)
					.include("reviewer", reviewer => reviewer.select("displayName", "name"))
					.include("unifiedApprovedBy", admin => admin.select("displayName", "name"))
					.include("submission", handIn =>
						handIn
							.select("phase")
							.include("themeProject", owned => owned.include("user", user => user.select("displayName", "name"))),
					)
					.all()
	const byId = new Map(reviews.map(review => [review.id, review]))
	const noteKinds = await openNoteKinds(ids)
	const now = Date.now()
	const all = ids.flatMap(id => {
		const review = byId.get(id)
		const project = review?.submission?.themeProject
		if (!review?.submission || !project || project.deletedAt || project.userId === viewerId) return []
		const approvedAt = parseDbTimestamp(review.createdAt)
		const row: UnifiedRow = {
			ageDays: Math.max(0, Math.floor((now - approvedAt.getTime()) / DAY_MS)),
			approvedAt: shortStamp(review.createdAt),
			id: review.id,
			kind: review.submission.phase === Phase.DESIGN ? "design" : "build",
			makerName: displayName(project.user, "A maker"),
			noteKinds: noteKinds.get(review.id) ?? [],
			projectName: projectDisplayTitle(project),
			reviewerName: displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
			sentAt: review.unifiedApprovedAt ? shortStamp(review.unifiedApprovedAt) : null,
			sentBy: review.unifiedApprovedAt ? displayName(review.unifiedApprovedBy, "Ticked in Airtable") : null,
			tier: review.tierOverride ?? review.frozenTier,
		}
		return [{ reviewer: review.reviewerId ?? "", row, sender: review.unifiedApprovedById ?? "base" }]
	})

	const q = filters.q.trim().toLowerCase()
	const inTab = all.filter(
		({ row }) =>
			(!filters.kind || row.kind === filters.kind)
			&& (!q || [row.projectName, row.makerName, row.reviewerName].some(text => text.toLowerCase().includes(q))),
	)
	const shown = inTab.filter(
		item =>
			(!filters.reviewer || item.reviewer === filters.reviewer)
			&& (filters.status !== "sent" || !filters.sender || item.sender === filters.sender),
	)
	return {
		counts: { sent: sentCount.count, waiting: waitingIds.length },
		reviewers: optionsOf(
			inTab.map(item => ({ label: item.row.reviewerName, value: item.reviewer })),
			filters.reviewer,
		),
		rows: shown.map(item => item.row),
		senders:
			filters.status === "sent"
				? optionsOf(
						inTab.map(item => ({ label: item.row.sentBy ?? "", value: item.sender })),
						filters.sender,
					)
				: [],
	}
}

/** Every editable column, from a map that may lack some: a missing one reads as empty. Listed out so the compiler checks it against `UNIFIED_EDITABLE`. */
const unifiedDefaults = (from: { [_: string]: string }): UnifiedFieldValues => ({
	addressLine1: from.addressLine1 ?? "",
	addressLine2: from.addressLine2 ?? "",
	birthday: from.birthday ?? "",
	city: from.city ?? "",
	codeUrl: from.codeUrl ?? "",
	country: from.country ?? "",
	description: from.description ?? "",
	email: from.email ?? "",
	firstName: from.firstName ?? "",
	githubUsername: from.githubUsername ?? "",
	lastName: from.lastName ?? "",
	overrideHoursSpent: from.overrideHoursSpent ?? "",
	overrideHoursSpentJustification: from.overrideHoursSpentJustification ?? "",
	playableUrl: from.playableUrl ?? "",
	slackId: from.slackId ?? "",
	state: from.state ?? "",
	zip: from.zip ?? "",
})

/** A cell as the form's text. */
const cellText = (value: unknown): string =>
	typeof value === "string" ? value : typeof value === "number" ? String(value) : ""

interface Generated {
	claimedHours: number | null
	fields: UnifiedFieldValues
	screenshots: string[]
}

/**
 * The approval's justification, composed from the decision when the review holds none.
 *
 * Approvals from 2026-11-25 until the decision route saved it again were stored without one, though the reviewer's technical features and any whole-project deflation note were kept. The reviewer's free-text hours justification of a per-entry deflation was not, so it is missing from what this composes.
 */
async function approvalJustification(review: {
	createdAt: string
	deflationReason: string | null
	frozenApprovedHours: number | null
	justification: string | null
	projectHours: number | null
	reviewer: { displayName: string | null; name: string | null } | null
	reviewerName: string | null
	submissionId: string
	technicalFeatures: string | null
}): Promise<string | null> {
	if (review.justification) return review.justification
	const reviewer = displayName(review.reviewer, review.reviewerName ?? "Reviewer")
	const viewer: ReviewViewer = {
		canOverride: false,
		canReviewHours: false,
		canReviewUnified: true,
		canSetGrant: false,
		displayName: reviewer,
		id: "",
		isAdmin: false,
		seesEmail: false,
		seesRiskFlags: false,
	}
	const detail = await getReviewDetail(review.submissionId, viewer)
	if (!detail) return null
	const text = composeJustification({
		approvedAt: parseDbTimestamp(review.createdAt),
		approvedHours: review.frozenApprovedHours ?? detail.breakdown.computedTotal,
		claimedHours: detail.breakdown.journalHoursClaimed + detail.breakdown.hackatimeClaimedHours,
		context: detail.justification,
		entries: detail.entries,
		hackatimeHours: detail.breakdown.hackatimeHours,
		hackatimeLinks: detail.breakdown.hackatimeLinks,
		...(review.projectHours === null ? {} : { hoursJustification: review.deflationReason ?? "", project: true }),
		reviewer,
		technicalFeatures: review.technicalFeatures ?? "",
	})
	return signedJustification(text, reviewer)
}

/**
 * What Half Life would put in each T2 column on its own: the row as hand-in writes it, with the hours and justification the decision wrote.
 *
 * The hours are the decision's figure – the approved total when the review cut the claim, else the claim – which is what `Optional - Override Hours Spent` holds after the decision (see `deflationColumns` in lib/airtable/review-decision). The justification is the approval's own account (see lib/review-platform/justification).
 */
async function generatedValues(review: {
	frozenApprovedHours: number | null
	justification: string | null
	phase: Phase
	themeProjectId: string
}): Promise<Generated> {
	const [cells, project] = await Promise.all([
		yswsFieldsFor(review.themeProjectId, review.phase, { preview: true }),
		db.orm.public.ThemeProject.whereUnique({ id: review.themeProjectId })
			.select("approvedHours", "designApprovedHours")
			.first(),
	])
	if (!cells || !project) throw new HttpError("NOT_FOUND", "The project behind this approval is gone")
	const claimed = numberCell(cells[fieldKey(YSWS_SUBMISSION.fields.hoursSelfReported)])
	// The decision's own figure, not the project's: an approval held for T2 has not written the approved hours onto the project yet, and the admin must check the number that will pay.
	const approved =
		review.frozenApprovedHours ?? (review.phase === Phase.DESIGN ? project.designApprovedHours : project.approvedHours)
	const hours =
		approved === null ? claimed : (deflationFor(approved, claimed)?.approvedHours ?? claimed ?? round2(approved))
	const fields: { [_: string]: string } = Object.fromEntries(
		UNIFIED_EDITABLE.map(key => [key, cellText(cells[fieldKey(YSWS_SUBMISSION.fields[key])])]),
	)
	const values: UnifiedFieldValues = {
		...unifiedDefaults(fields),
		overrideHoursSpent: hours === null ? "" : String(hours),
		overrideHoursSpentJustification: review.justification ?? "",
	}
	const shots: unknown = cells[fieldKey(YSWS_SUBMISSION.fields.screenshot)]
	const screenshots = Array.isArray(shots)
		? shots.flatMap((shot: unknown) => (isRecord(shot) && typeof shot.url === "string" ? [shot.url] : []))
		: []
	return { claimedHours: claimed, fields: values, screenshots }
}

/** The images a screenshot can be picked from: the cover, the hand-in's attachments, the phase's journal images, then the README's images. */
async function screenshotOptions(
	submission: {
		attachmentKeys: readonly (string | null)[] | null
		phase: Phase
		themeProjectId: string
	},
	repoLink: string | null,
): Promise<string[]> {
	const [project, sessions, readme] = await Promise.all([
		db.orm.public.ThemeProject.whereUnique({ id: submission.themeProjectId }).select("coverImageKey").first(),
		db.orm.public.WorkSession.where({
			deletedAt: null,
			phase: submission.phase,
			themeProjectId: submission.themeProjectId,
		})
			.include("media", media => media.orderBy(m => m.sortOrder.asc()))
			.orderBy(session => session.createdAt.asc())
			.all(),
		readmeImageUrls(repoLink).catch((err: unknown) => {
			console.warn("[unified] README images unavailable:", err)
			return []
		}),
	])
	const keys = [
		project?.coverImageKey ?? null,
		...(submission.attachmentKeys ?? []),
		...sessions.flatMap(session => session.media.map(m => m.objectKey)),
	]
	const urls = keys.map(key => publicUrlFor(key ?? null)).filter((url): url is string => Boolean(url))
	return [...new Set([...urls, ...readme])]
}

/** Why the row can't be written from here, or null when it can. */
async function airtableProblem(themeProjectId: string, phase: Phase): Promise<string | null> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return "Airtable sync is off in the program settings, so nothing can be sent."
	if (!getAirtableConfig()) return "Airtable isn't configured on this deployment, so nothing can be sent."
	if (!(await lastRecordId(themeProjectId, phase)))
		return "This hand-in has no Airtable row. Retry its sync from the project's admin page first."
	return null
}

/** A build goes to the unified database after its design, so the screen says whether the design is there yet. Null for a design. */
async function designSentAtFor(themeProjectId: string, phase: Phase): Promise<string | null> {
	if (phase !== Phase.BUILD) return null
	const design = await db.orm.public.SubmissionReview.where({ invalidated: false, result: ReviewResult.APPROVED })
		.where(row => row.submission.some(other => other.themeProjectId.eq(themeProjectId)))
		.where(row => row.submission.some(other => other.phase.eq(Phase.DESIGN)))
		.orderBy(row => row.createdAt.desc())
		.select("unifiedApprovedAt")
		.first()
	return design?.unifiedApprovedAt ? shortStamp(design.unifiedApprovedAt) : ""
}

/** A reviewer's Slack display name, which is how T2 admins know them, or null when Slack has none to give. */
async function slackNameOf(
	reviewer: { slackDisplayName: string | null; slackId: string | null } | null,
): Promise<string | null> {
	if (reviewer?.slackDisplayName) return reviewer.slackDisplayName
	if (!reviewer?.slackId) return null
	const name = await getSlackUserName(reviewer.slackId)
	// The lookup answers a `<@id>` mention when Slack had no name, which would show as raw text here.
	return name.startsWith("<@") ? null : name
}

/** The approval as T2 shows it, or null when it is not a standing website approval this admin may check. */
export async function getUnifiedReview(
	reviewId: string,
	viewerId: string,
	filters: UnifiedQueueFilters,
): Promise<UnifiedReviewDetail | null> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.include("reviewer", reviewer => reviewer.select("displayName", "name", "slackDisplayName", "slackId"))
		.include("unifiedApprovedBy", admin => admin.select("displayName", "name"))
		.include("submission", handIn =>
			handIn.include("themeProject", owned => owned.include("user", user => user.select("displayName", "id", "name"))),
		)
		.first()
	const submission = review?.submission
	const project = submission?.themeProject
	const maker = project?.user
	if (!review || !submission || !project || !maker || project.deletedAt) return null
	if (review.invalidated || review.result !== ReviewResult.APPROVED || review.reviewerId === null) return null
	if (project.userId === viewerId) return null

	const [generated, options, problem, queue, designSentAt, reviewerSlackName, notes] = await Promise.all([
		approvalJustification(review).then(justification =>
			generatedValues({
				frozenApprovedHours: review.frozenApprovedHours,
				justification,
				phase: submission.phase,
				themeProjectId: project.id,
			}),
		),
		screenshotOptions(submission, project.githubRepo),
		airtableProblem(project.id, submission.phase),
		review.unifiedApprovedAt ? Promise.resolve(null) : unifiedQueueFast(viewerId, filters),
		designSentAtFor(project.id, submission.phase),
		slackNameOf(review.reviewer),
		unifiedNotesFor(review.id, viewerId),
	])
	const overrides = parseUnifiedOverrides(review.unifiedOverrides)
	const screenshots = overrides.screenshots ?? generated.screenshots

	const index = queue ? queue.indexOf(review.id) : -1
	const others = queue ? queue.filter(id => id !== review.id) : []
	return {
		airtableProblem: problem,
		buildFailureWriteup: submission.phase === Phase.BUILD && hasBuildFailureWriteup(submission),
		claimedHours: generated.claimedHours ?? 0,
		designSentAt,
		fields: UNIFIED_EDITABLE.map(key => ({
			generated: generated.fields[key],
			key,
			label: YSWS_SUBMISSION.fields[key].name,
			value: overrides.fields[key] ?? generated.fields[key],
		})),
		generatedScreenshots: generated.screenshots,
		id: review.id,
		kind: submission.phase === Phase.DESIGN ? "design" : "build",
		makerName: displayName(maker, "A maker"),
		maxScreenshots: MAX_SCREENSHOTS,
		nextId: (index >= 0 ? (queue?.slice(index + 1).find(id => id !== review.id) ?? others[0]) : others[0]) ?? null,
		// The next one after this in the queue, wrapping round, as Fabricate's Skip does.
		notes,
		position: index >= 0 ? index + 1 : null,
		projectId: project.id,
		projectName: projectDisplayTitle(project),
		reviewedAt: shortStamp(review.createdAt),
		reviewerMessage: review.feedback.trim(),
		reviewerName: reviewerSlackName ?? displayName(review.reviewer, review.reviewerName ?? "A reviewer"),
		screenshotOptions: [...new Set([...screenshots, ...generated.screenshots, ...options])],
		screenshots,
		sent: review.unifiedApprovedAt
			? { at: shortStamp(review.unifiedApprovedAt), by: displayName(review.unifiedApprovedBy) }
			: null,
		submissionId: submission.id,
		tier: review.tierOverride ?? review.frozenTier,
		total: queue?.length ?? 0,
	}
}

const isHttpUrl = (url: string): boolean => {
	try {
		const parsed = new URL(url)
		return parsed.protocol === "http:" || parsed.protocol === "https:"
	} catch {
		return false
	}
}

export interface UnifiedSaveInput {
	/** True to tick `Automation - Submit to Unified YSWS` once the fields are written. */
	approve: boolean
	fields: { [_: string]: string }
	screenshots: string[]
}

/**
 * Save an admin's T2 fields and write them to the row, and on approval send it to the unified database.
 *
 * Only the fields that differ from Half Life's own values are kept as overrides, so later writes of the row keep the admin's corrections and still pick up everything else (see lib/airtable/unified-overrides). The row itself is written whole – every T2 column as the screen showed it – because that is what the admin checked.
 *
 * The approval is stamped only after Airtable took the write. A refused write leaves the approval waiting, with the overrides saved, so a second try needs nothing re-typed.
 */
export async function saveUnifiedReview(
	reviewId: string,
	adminId: string,
	input: UnifiedSaveInput,
): Promise<{ sent: boolean }> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.select(
			"createdAt",
			"deflationReason",
			"feedback",
			"frozenApprovedHours",
			"id",
			"invalidated",
			"justification",
			"projectHours",
			"reason",
			"result",
			"reviewerEmail",
			"reviewerId",
			"reviewerName",
			"submissionId",
			"technicalFeatures",
			"unifiedApprovedAt",
		)
		.include("reviewer", reviewer => reviewer.select("displayName", "name"))
		.include("submission", handIn =>
			handIn
				.select("failureHowToFix", "failureWhatBroke", "notes", "phase", "themeProjectId")
				.include("themeProject", owned => owned.select("buildStatus", "deletedAt", "designStatus", "userId")),
		)
		.first()
	const submission = review?.submission
	const project = submission?.themeProject
	if (!review || !submission || !project || project.deletedAt || review.reviewerId === null)
		throw new HttpError("NOT_FOUND", "No such website approval")
	if (review.invalidated || review.result !== ReviewResult.APPROVED)
		throw new HttpError("CONFLICT", "This approval no longer stands")
	// A held approval still has its phase `in_review`: this save is what applies it. A legacy approval is already `approved`.
	const status = statusFor(project, submission.phase)
	const held = status === PhaseStatus.in_review
	if (status !== PhaseStatus.approved && !held)
		throw new HttpError("PHASE_LOCKED", "This phase is no longer waiting for its approval")
	if (project.userId === adminId) throw new HttpError("FORBIDDEN", "You can't send your own project to Unified")
	if (input.approve && review.unifiedApprovedAt)
		throw new HttpError("ALREADY_RESOLVED", "This approval was already sent to Unified")

	// Check the row can be sent before applying: an approval must not pay a maker whose row has nowhere to go. The write itself can still fail after this, which the retry handles.
	const problem = await airtableProblem(submission.themeProjectId, submission.phase)
	const recordId = await lastRecordId(submission.themeProjectId, submission.phase)
	if (problem || !recordId) throw new HttpError("NOT_CONFIGURED", problem ?? "This hand-in has no Airtable row")

	// Kept on the review once composed, so the row's later writes carry the same account.
	const justification = await approvalJustification(review)
	if (justification && !review.justification)
		await db.orm.public.SubmissionReview.where({ id: review.id }).updateAll({ justification })

	const generated = await generatedValues({
		frozenApprovedHours: review.frozenApprovedHours,
		justification,
		phase: submission.phase,
		themeProjectId: submission.themeProjectId,
	})

	const overrides: UnifiedOverrides = { fields: {} }
	const values = { ...generated.fields }
	for (const [key, text] of Object.entries(input.fields)) {
		if (!isUnifiedFieldKey(key)) continue
		if (key === "overrideHoursSpent" && text.trim() !== "" && hoursCell(text) === null)
			throw new HttpError("VALIDATION_FAILED", "Hours spent must be a number of 0 or more")
		values[key] = text.trim()
		if (unifiedCell(key, text) !== unifiedCell(key, generated.fields[key])) overrides.fields[key] = text.trim()
	}

	const screenshots = [...new Set(input.screenshots.map(url => url.trim()).filter(Boolean))]
	if (screenshots.length > MAX_SCREENSHOTS)
		throw new HttpError("VALIDATION_FAILED", `Pick at most ${MAX_SCREENSHOTS} screenshots`)
	if (!screenshots.every(isHttpUrl)) throw new HttpError("VALIDATION_FAILED", "Screenshots must be http(s) links")
	if (input.approve && screenshots.length === 0)
		throw new HttpError("VALIDATION_FAILED", "Pick at least one screenshot")
	// A build's Playable URL is its demo video, which Unified requires. A build generated without one (a forced hand-in, an import) can still be sent once an admin adds the link here; a build handed in with a failure write-up instead of a video goes without one.
	if (input.approve && playableUrlMissing(submission.phase, values.playableUrl, submission))
		throw new HttpError(
			"VALIDATION_FAILED",
			"Build approvals need a playable video URL: add the build's demo video link before sending it to Unified",
		)
	if (screenshots.join("\n") !== generated.screenshots.join("\n")) overrides.screenshots = screenshots

	// Applying the approval is what moves the phase, pays the coins and the grant, and makes the row's own status `Approved`. It sits after the checks above, so a refused send leaves a held approval held rather than paid but unsent. A legacy approval paid at T1 returns null and is left alone.
	const applied = input.approve ? await applyHeldApproval(review.id, adminId) : null

	await db.orm.public.SubmissionReview.where({ id: review.id }).updateAll({
		// Spread into a plain object, which is what the JSON column takes.
		unifiedOverrides:
			overrides.screenshots || Object.keys(overrides.fields).length > 0
				? {
						fields: { ...overrides.fields },
						...(overrides.screenshots ? { screenshots: [...overrides.screenshots] } : {}),
					}
				: null,
	})

	// The status and the note travel with the send, so the decision the maker hears is the one that was checked. On a held approval the row moves from Pending Review to Approved here and Loops sends the email; on a legacy row the values already stand, so this only refreshes them and sends nothing new. Written before the send so a refusal leaves the approval waiting rather than half-sent.
	if (input.approve) {
		const mirrored = await syncReviewDecisionToYsws(
			submission.themeProjectId,
			submission.phase,
			YSWS_REVIEW_STATUS.approved,
			review.feedback || null,
			review.reviewerEmail,
			review.deflationReason,
			review.reason,
			justification,
		)
		if (!mirrored.updated && mirrored.reason !== "no_row" && mirrored.reason !== "sync_disabled")
			throw new HttpError("UNAVAILABLE", `Airtable refused the approval's status: ${mirrored.reason ?? "unknown"}`)
	}

	const cells: { [_: string]: unknown } = {}
	for (const key of UNIFIED_EDITABLE) cells[fieldKey(YSWS_SUBMISSION.fields[key])] = unifiedCell(key, values[key])
	cells[fieldKey(YSWS_SUBMISSION.fields.screenshot)] = screenshots.map(url => ({ url }))
	if (input.approve) {
		cells[fieldKey(YSWS_SUBMISSION.fields.submitToUnified)] = true
		// The admin sending it on is its T2 Reviewer. Left out on a base without the column, which would refuse the whole write.
		const config = getAirtableConfig()
		if (config && (await columnExists(config, YSWS_SUBMISSION.tableId, YSWS_SUBMISSION.fields.t2Reviewer.name))) {
			const admin = await db.orm.public.User.whereUnique({ id: adminId }).select("email").first()
			cells[fieldKey(YSWS_SUBMISSION.fields.t2Reviewer)] = admin?.email ?? ""
		}
	}
	const written = await updateYswsRecord(recordId, cells)
	if (!written.ok)
		throw new HttpError(
			"UNAVAILABLE",
			// Say plainly when the approval already landed: the maker is paid and the phase approved, only this
			// row write is outstanding, and the approval stays unstamped in this queue until a retry lands it.
			// Without that sentence the error reads as "nothing happened" and a paid approval gets abandoned.
			`${applied ? "The approval was applied and paid, but the Airtable row was not sent. Fix the row and retry this save – retrying completes the send without paying twice. " : ""}${
				written.reason === "row_gone"
					? "The Airtable row is gone. Retry the hand-in's sync from the project's admin page."
					: `Airtable refused the write: ${written.reason}`
			}`,
		)

	// The approval was applied by this save, so it is published now – after the row write above, so a refusal
	// there leaves the approval unstamped and unpublished for a retry (which finds it already applied, writes
	// the row, stamps it and sends the maker's notice through `notifyApprovalSentOn` below). Publishing first
	// would tell Robert and the row's followers about a send that had not reached Airtable.
	if (applied)
		await publishReviewDecision(
			applied,
			{
				deflationReason: review.deflationReason,
				feedback: review.feedback,
				justification,
				reason: review.reason,
				reviewerEmail: review.reviewerEmail,
			},
			{ skipMirror: true },
		)

	if (!input.approve) return { sent: false }
	const stamped = await db.orm.public.SubmissionReview.where({ id: review.id })
		.where(row => row.unifiedApprovedAt.isNull())
		.updateAndCount({ unifiedApprovedAt: formatDbTimestamp(new Date()), unifiedApprovedById: adminId })
	if (stamped > 0) await notifyApprovalSentOn([review.id])
	return { sent: true }
}
