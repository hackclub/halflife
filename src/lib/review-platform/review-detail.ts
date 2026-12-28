import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { appBaseUrl, projectUrl } from "@/lib/app-url"
import { avatarUrl } from "@/lib/avatar"
import { listBom } from "@/lib/bom"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { TIERS } from "@/lib/config/tiers"
import { displayName } from "@/lib/display-name"
import { type HoursSource, Phase, PhaseStatus, ReviewResult, TimelineCommentTargetKind } from "@/lib/enums"
import { reviewBreakdown } from "@/lib/hours-decision"
import { countsTowardJournalHours } from "@/lib/hours-rollup"
import { lapseTimelapseUrl } from "@/lib/lapse"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { carriedProjectDeflation } from "@/lib/review-hours"
import {
	approvalStamp,
	buildOnlyNote,
	buildWriteupParagraph,
	type JustificationContext,
	justificationSignOff,
} from "@/lib/review-platform/justification"
import { renderReviewMarkdown } from "@/lib/review-platform/markdown"
import { reviewImageKeys } from "@/lib/review-platform/missing-images"
import type { QueueFilters } from "@/lib/review-platform/queue-filters"
import { nextPending } from "@/lib/review-platform/queue-list"
import { reviewRepoFrom } from "@/lib/review-platform/repo"
import { ageDays, deciderName, shortDate, statusOf, toRows } from "@/lib/review-platform/review-rows"
import type {
	ReviewDetail,
	ReviewDispute,
	ReviewEntry,
	ReviewHistoryItem,
	ReviewViewer,
} from "@/lib/review-platform/types"
import { telescreenForReview } from "@/lib/telescreen"
import { parseDbTimestamp } from "@/lib/time"
import { timelineCommentsFor } from "@/lib/timeline-comments"
import { publicUrlFor } from "@/lib/uploads/r2"

/** Submissions with the claim, project and maker a row needs, loaded in the same query. */
const submissionRows = () =>
	db.orm.public.PhaseSubmission.include("claim", claim =>
		claim.select("expiresAt").include("reviewer", reviewer => reviewer.select("displayName", "id", "name")),
	).include("themeProject", project =>
		project
			.select("id", "requestedTier", "theme", "tier", "title")
			.include("user", user => user.select("displayName", "fraudFlagged", "id", "name")),
	)

/** One phase's journal, oldest first, with what each entry draws. */
const journalSessions = (themeProjectId: string, phase: Phase) =>
	db.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
		.include("media", media => media.orderBy(m => m.sortOrder.asc()))
		.include("timelapses")
		.orderBy(session => session.createdAt.asc())
		.all()

/** The timelapse links a reviewer can open: on Lapse by id, or at the playback URL a row without one carries. */
function timelapseLinks(timelapses: readonly { externalId: string | null; playbackUrl: string | null }[]): string[] {
	return timelapses.flatMap(t => {
		if (t.externalId) return [lapseTimelapseUrl(t.externalId)]
		return t.playbackUrl ? [t.playbackUrl] : []
	})
}

/**
 * What the decision panel composes an approval's justification from (see lib/review-platform/justification).
 *
 * The links are absolute because the text leaves Half Life: it is read in the unified database by people who have never opened the platform. With no public origin they are empty rather than starting at `/`.
 */
function justificationContext(opts: {
	/** A build's design hours as approved, so the build's account can say they are not in its own total. */
	designHours: number | null
	/** A build's failure write-up paragraph, when it was handed in as not working yet. */
	writeup: string | null
	hackatimeId: string | null
	hackatimeProjects: string[]
	kind: "design" | "build"
	projectId: string
	repoLink: string | null
	submittedAt: Date
	theme: string
	timeZone: string
	title: string
	viewer: ReviewViewer
}): JustificationContext {
	const base = appBaseUrl()
	return {
		hackatimeId: opts.hackatimeId,
		hackatimeProjects: opts.hackatimeProjects,
		// A build is the second row for the same repository in the unified database, so its account says outright that the design's time is not in it.
		intro: `This is the ${opts.kind} submission of ${opts.title} for Half Life (${opts.theme}). Submitted ${approvalStamp(opts.submittedAt, opts.timeZone)}.${opts.kind === "build" ? ` ${buildOnlyNote(opts.designHours)}` : ""}`,
		journalingUrl: base ? `${base}/docs/journalling` : "",
		projectUrl: projectUrl(opts.projectId),
		repoLink: opts.repoLink,
		signOff: justificationSignOff(opts.viewer.displayName),
		submittingUrl: base ? `${base}/docs/${opts.kind === "build" ? "submitting-builds" : "submitting"}` : "",
		timeZone: opts.timeZone,
		writeup: opts.writeup,
	}
}

/** One journal entry as the review screen draws it: body HTML, images, timelapses, and the title suppression for entries whose title is just their own opening line. */
function entryOf(
	session: {
		content: string | null
		effectiveDate: string | null
		hoursApproved: number | null
		hoursClaimed: number
		hoursSource: HoursSource
		id: string
		media: readonly { objectKey: string }[]
		reviewComments: string | null
		timelapses: readonly {
			coveredSeconds: number | null
			externalId: string | null
			playbackUrl: string | null
			runtimeSeconds: number | null
		}[]
		title: string
	},
	submittedDay: string,
	missingImageCount: number,
): ReviewEntry {
	const images = session.media.flatMap(m => {
		const url = publicUrlFor(m.objectKey)
		return url ? [url] : []
	})
	return {
		approvedSeconds: session.hoursApproved === null ? null : Math.round(session.hoursApproved * 3600),
		bodyHtml: renderReviewMarkdown(session.content ?? ""),
		// A Hackatime-tracked entry's time arrives through its link, so it counts for nothing here and is shown as evidence only.
		countsHours: countsTowardJournalHours(session),
		date: session.effectiveDate ?? submittedDay,
		id: session.id,
		imageUrls: images,
		missingImageCount,
		reviewerNote: session.reviewComments,
		secondsSpent: Math.round(session.hoursClaimed * 3600),
		timelapseSeconds: session.timelapses.reduce((sum, t) => sum + (t.coveredSeconds ?? t.runtimeSeconds ?? 0), 0),
		timelapseUrls: timelapseLinks(session.timelapses),
		// Most entries' titles are the opening of their own body, which would print the same sentence twice; those read by date instead, as Fabricate's untitled entries do.
		// A title that is an image line is never a real one: it was cut from the body at 200 characters, and the body's image URLs have since been rewritten, so it no longer matches the body either.
		title:
			session.title.trimStart().startsWith("![") || (session.content ?? "").trimStart().startsWith(session.title.trim())
				? ""
				: session.title,
	}
}

/** The project's earlier hand-ins as history rows: each one's standing decision, named according to what this viewer may see. */
function historyOf(
	history: readonly {
		createdAt: string
		id: string
		phase: Phase
		resolvedAt: string | null
		resolvedResult: ReviewResult | null
		reviews: readonly {
			feedback: string | null
			frozenTier: number | null
			reason: string | null
			reviewer: { displayName: string | null; name: string | null } | null
			reviewerId: string | null
			reviewerName: string | null
			tierOverride: number | null
		}[]
	}[],
	viewer: ReviewViewer,
): ReviewHistoryItem[] {
	return history.map(submission => {
		const review = submission.reviews[0] ?? null
		return {
			feedback: review?.feedback ?? null,
			id: submission.id,
			kind: submission.phase === Phase.DESIGN ? "design" : "build",
			reason: viewer.seesRiskFlags ? (review?.reason ?? null) : null,
			reviewedAt: submission.resolvedAt ? shortDate(parseDbTimestamp(submission.resolvedAt)) : null,
			reviewerName: review ? deciderName(review, viewer) : null,
			status: statusOf(submission.resolvedResult),
			submittedAt: shortDate(parseDbTimestamp(submission.createdAt)),
			submittedAtMs: parseDbTimestamp(submission.createdAt).getTime(),
			tier: review?.tierOverride ?? review?.frozenTier ?? null,
		}
	})
}

/** The dispute thread as the review screen draws it, with its closer named from the by-id lookup. */
function disputeOf(
	dispute: {
		createdAt: string
		id: string
		messages: readonly {
			author: { displayName: string | null; image: string | null; name: string | null; slackId: string | null } | null
			authorId: string
			body: string
			createdAt: string
			fromReviewer: boolean
			id: string
		}[]
		note: string
		outcome: ReviewDispute["outcome"]
		resolvedAt: string | null
		resolvedById: string | null
	} | null,
	resolver: { displayName: string | null; image: string | null; name: string | null; slackId: string | null } | null,
): ReviewDispute | null {
	if (!dispute) return null
	return {
		createdAt: parseDbTimestamp(dispute.createdAt).toISOString(),
		id: dispute.id,
		messages: dispute.messages.map(message => ({
			at: parseDbTimestamp(message.createdAt).toISOString(),
			author: displayName(message.author, message.fromReviewer ? "A reviewer" : "The maker"),
			authorId: message.authorId,
			authorImage: avatarUrl(message.author),
			body: message.body,
			fromReviewer: message.fromReviewer,
			id: message.id,
		})),
		note: dispute.note,
		outcome: dispute.outcome,
		resolvedAt: dispute.resolvedAt ? parseDbTimestamp(dispute.resolvedAt).toISOString() : null,
		resolvedById: dispute.resolvedById,
		resolvedByImage: resolver ? avatarUrl(resolver) : null,
		resolvedByName: resolver ? displayName(resolver, "A reviewer") : null,
	}
}

export async function getReviewDetail(
	submissionId: string,
	viewer: ReviewViewer,
	filters: QueueFilters | null = null,
): Promise<ReviewDetail | null> {
	const row = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("claim", claim => claim.include("reviewer", reviewer => reviewer.select("displayName", "id", "name")))
		.include("dispute", disp =>
			disp.include("messages", messages =>
				messages
					.include("author", author => author.select("displayName", "image", "name", "slackId"))
					.orderBy(message => message.createdAt.asc()),
			),
		)
		.include("reviews", reviews =>
			reviews
				.include("reviewer", reviewer => reviewer.select("displayName", "image", "name", "slackId"))
				.orderBy(review => review.createdAt.desc()),
		)
		.include("themeProject", proj =>
			proj.include("user", user =>
				user.select(
					"displayName",
					"email",
					"fraudFlagged",
					"hackatimeUserId",
					"id",
					"image",
					"name",
					"slackId",
					"verificationStatus",
				),
			),
		)
		.first()
	const project = row?.themeProject
	const maker = project?.user
	if (!row || !project || !maker || project.deletedAt) return null
	// Your own work is not reviewable by you, so it is not visible here either – the same null the console returns, which does not confirm that the submission exists.
	if (project.userId === viewer.id) return null

	// The timeline entries on this ship that can carry internal comments: its hand-in, its standing decision, and the dispute's note, outcome, and messages.
	const standingReviewId = row.reviews.find(review => !review.invalidated)?.id
	const commentTargets = [
		{ id: row.id, kind: TimelineCommentTargetKind.RESUBMISSION },
		...(standingReviewId ? [{ id: standingReviewId, kind: TimelineCommentTargetKind.DECISION }] : []),
		...(row.dispute
			? [
					{ id: row.dispute.id, kind: TimelineCommentTargetKind.DISPUTE_NOTE },
					{ id: row.dispute.id, kind: TimelineCommentTargetKind.DISPUTE_OUTCOME },
					...row.dispute.messages.map(message => ({
						id: message.id,
						kind: TimelineCommentTargetKind.DISPUTE_MESSAGE,
					})),
				]
			: []),
	]

	const [
		breakdown,
		sessions,
		designSessions,
		history,
		makerSubmissions,
		bom,
		next,
		links,
		settings,
		notes,
		lastDecision,
		telescreen,
		resolver,
	] = await Promise.all([
		reviewBreakdown(row.themeProjectId, row.phase, { asDecided: row.resolvedResult === ReviewResult.APPROVED }),
		journalSessions(row.themeProjectId, row.phase),
		row.phase === Phase.BUILD ? journalSessions(row.themeProjectId, Phase.DESIGN) : Promise.resolve([]),
		db.orm.public.PhaseSubmission.where({ themeProjectId: row.themeProjectId })
			.where(submission => submission.id.neq(row.id))
			.include("reviews", reviews =>
				reviews
					.where({ invalidated: false })
					.include("reviewer", reviewer => reviewer.select("displayName", "image", "name", "slackId"))
					.orderBy(review => review.createdAt.desc()),
			)
			.orderBy(submission => submission.createdAt.desc())
			.all(),
		submissionRows()
			.where(submission =>
				submission.themeProject.some(other => and(other.userId.eq(maker.id), other.deletedAt.isNull())),
			)
			.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult", "themeProjectId")
			.orderBy(submission => submission.createdAt.desc())
			.limit(30)
			.all(),
		listBom(row.themeProjectId),
		row.resolvedAt ? Promise.resolve(null) : nextPending(viewer, row, filters),
		db.orm.public.HackatimeLink.where({ phase: row.phase, themeProjectId: row.themeProjectId })
			.select("hackatimeProject")
			.all(),
		getProgramSettings(),
		// Every note is about the project, whichever ship it was written from. A cleared flag is only a record.
		db.orm.public.ReviewNote.where({ clearedAt: null, themeProjectId: project.id })
			.include("author", author => author.select("displayName", "image", "name", "slackId"))
			.orderBy(note => note.createdAt.asc())
			.all(),
		// The viewer's own most recent decision, for the header's way back to it.
		db.orm.public.SubmissionReview.where({ invalidated: false, reviewerId: viewer.id })
			.orderBy(review => review.createdAt.desc())
			.select("submissionId")
			.first(),
		telescreenForReview(row.themeProjectId),
		// Who closed the dispute, fetched by the id on its row (the model has no resolver relation), so the closed line can name them.
		row.dispute?.resolvedById
			? db.orm.public.User.whereUnique({ id: row.dispute.resolvedById })
					.select("displayName", "id", "image", "name", "slackId")
					.first()
			: Promise.resolve(null),
	])

	// Loaded after the history query, whose same-phase hand-ins are dispute timeline entries on this ship's paper and can carry comments before any of them has a review.
	const timelineCommentRows = await timelineCommentsFor(row.themeProjectId, [
		...commentTargets,
		...history
			.filter(other => other.phase === row.phase)
			.map(other => ({ id: other.id, kind: TimelineCommentTargetKind.RESUBMISSION })),
	])

	const now = new Date()
	const submittedAt = parseDbTimestamp(row.createdAt)
	const status = statusOf(row.resolvedResult)
	const claimExpires = row.claim ? parseDbTimestamp(row.claim.expiresAt) : null
	const claimLive = status === "pending" && claimExpires !== null && claimExpires > now
	const standing = row.reviews.find(review => !review.invalidated) ?? null
	const phaseStatus = statusFor(project, row.phase)
	// An approval the console held for T2 is still `in_review`: its reviewer can change it or adjust its hours until T2 applies it.
	const heldApproval = status === "approved" && phaseStatus === PhaseStatus.in_review
	// The decision still stands as made: the phase is where it left it, T2 hasn't sent it on, and the maker hasn't handed in again.
	const decisionStands =
		standing !== null
		&& status !== "pending"
		&& standing.unifiedApprovedAt === null
		&& (heldApproval
			|| phaseStatus
				=== (status === "approved"
					? PhaseStatus.approved
					: status === "rejected"
						? PhaseStatus.rejected
						: PhaseStatus.update_requested))
		&& !history.some(other => other.phase === row.phase && other.createdAt > row.createdAt)
	// The same conditions `takeBackDecision` enforces, so the button shows only where it would work.
	const canTakeBack = decisionStands && (standing.reviewerId === viewer.id || viewer.canOverride)
	// The same conditions `adjustDecidedHours` enforces: the decision's own reviewer, or a T2 admin, until T2 sends an approval on.
	const canAdjustHours =
		viewer.canReviewHours && decisionStands && (standing.reviewerId === viewer.id || viewer.canReviewUnified)
	const decidedLock = decisionStands
		? "Only the reviewer who decided this, or T2, can change its hours."
		: "The project has moved on since this decision, so its hours can't be changed."
	const hoursLocked =
		!viewer.canReviewHours || standing === null || status === "pending" || canAdjustHours
			? null
			: standing.unifiedApprovedAt === null
				? decidedLock
				: "T2 has sent this approval on, so its hours can't be changed."

	const carriedDeflation =
		status === "pending" ? await carriedProjectDeflation(row.themeProjectId, row.phase, sessions) : null

	const origin = process.env.S3_PUBLIC_URL ?? ""
	const imageKeysBySession = new Map(
		[...sessions, ...designSessions].map(session => [
			session.id,
			reviewImageKeys(
				session.content,
				session.media.map(media => media.objectKey),
				origin,
			),
		]),
	)
	const allImageKeys = [...new Set([...imageKeysBySession.values()].flat())]
	const recordedImageKeys =
		allImageKeys.length === 0
			? new Set<string>()
			: new Set(
					(
						await db.orm.public.UploadedObject.where(image => image.objectKey.in(allImageKeys))
							.select("objectKey")
							.all()
					).map(record => record.objectKey),
				)

	const missingImageCount = (sessionId: string): number =>
		(imageKeysBySession.get(sessionId) ?? []).filter(key => !recordedImageKeys.has(key)).length

	const toEntry = (session: (typeof sessions)[number]): ReviewEntry =>
		entryOf(session, row.createdAt.slice(0, 10), missingImageCount(session.id))
	const entries: ReviewEntry[] = sessions.map(toEntry)

	const earlier: ReviewHistoryItem[] = historyOf(history, viewer)
	const designs = earlier.filter(item => item.kind === "design")
	const approvedDesign = designs.find(item => item.status === "approved")

	const dispute: ReviewDispute | null = disputeOf(row.dispute, resolver)

	const attachments = (row.attachmentKeys ?? []).flatMap(key => {
		const url = key ? publicUrlFor(key) : null
		return url ? [url] : []
	})
	const cover = publicUrlFor(project.coverImageKey)
	// A build's demo video rides on the hand-in itself, and is shown apart from the gallery: it is what a build is reviewed on first.
	const demo = row.phase === Phase.BUILD ? publicUrlFor(row.demoVideoKey ?? null) : null

	return {
		bom,
		bomTaxShippingUsd: project.bomTaxShippingUsd ?? 0,
		breakdown,
		design:
			row.phase === Phase.BUILD
				? {
						approvedAt: approvedDesign?.reviewedAt ?? null,
						approvedHours: project.designApprovedHours ?? null,
						entries: designSessions.map(toEntry),
						submissionId: (approvedDesign ?? designs[0])?.id ?? null,
					}
				: null,
		dispute,
		entries,
		history: earlier,
		justification: justificationContext({
			designHours: project.designApprovedHours ?? null,
			hackatimeId: maker.hackatimeUserId,
			hackatimeProjects: links.map(link => link.hackatimeProject),
			kind: row.phase === Phase.DESIGN ? "design" : "build",
			projectId: project.id,
			repoLink: project.githubRepo,
			submittedAt,
			theme: themeLabel(project.theme),
			timeZone: settings.programTimezone,
			title: projectDisplayTitle(project),
			viewer,
			writeup: row.phase === Phase.BUILD ? buildWriteupParagraph(row) : null,
		}),
		lastDecisionId: lastDecision && lastDecision.submissionId !== row.id ? lastDecision.submissionId : null,
		maker: {
			email: viewer.seesEmail ? maker.email : null,
			fraudFlagged: viewer.seesRiskFlags ? maker.fraudFlagged : false,
			hasTelescreen: maker.slackId !== null,
			id: maker.id,
			image: avatarUrl(maker),
			name: displayName(maker, "A maker"),
			// The Slack id itself only travels with the roles that may see the email, as in the console's review
			// detail; everyone else gets the `hasTelescreen` boolean and the server-side telescreen redirect.
			slackId: viewer.seesEmail ? maker.slackId : null,
			verificationStatus: viewer.seesRiskFlags ? maker.verificationStatus : null,
		},
		makerShips: (await toRows(makerSubmissions, viewer)).filter(other => other.id !== row.id),
		nextId: next,
		notes: notes.map(note => ({
			at: shortDate(parseDbTimestamp(note.createdAt)),
			author: displayName(note.author, "A reviewer"),
			authorId: note.authorId,
			body: note.body,
			flag: note.flag,
			id: note.id,
		})),
		project: {
			description: project.description,
			githubRepo: reviewRepoFrom(project.githubRepo),
			id: project.id,
			phaseStatus,
			repoLink: project.githubRepo,
			requestedTier: project.requestedTier,
			theme: themeLabel(project.theme),
			themeKey: project.theme,
			tier: project.tier,
			title: projectDisplayTitle(project),
		},
		ship: {
			ageDays: ageDays(submittedAt, now),
			canAdjustHours,
			canTakeBack,
			carriedDeflation,
			changesSinceLast: row.changesSinceLast,
			claimExpiresAt: claimLive && claimExpires !== null ? claimExpires.toISOString() : null,
			claimedByViewer: claimLive && row.claim?.reviewerId === viewer.id,
			claimerName: claimLive ? displayName(row.claim?.reviewer, "Another reviewer") : null,
			decision: standing
				? {
						deflationReason: standing.deflationReason,
						feedback: standing.feedback,
						grantUsd: standing.grantUsdOverride ?? standing.frozenGrantUsd,
						hours: standing.hoursOverride ?? standing.frozenApprovedHours,
						hoursSetByHand: standing.hoursOverride !== null && standing.projectHours === null,
						justification: standing.justification,
						projectHours: standing.projectHours,
						reason: viewer.seesRiskFlags ? standing.reason : null,
						reviewedAt: shortDate(parseDbTimestamp(standing.createdAt)),
						reviewedAtMs: parseDbTimestamp(standing.createdAt).getTime(),
						reviewerId: standing.reviewerId,
						reviewerImage: avatarUrl(standing.reviewer),
						reviewerName: deciderName(standing, viewer),
						reviewId: standing.id,
						technicalFeatures: standing.technicalFeatures,
						tier: standing.tierOverride ?? standing.frozenTier,
						unified:
							standing.reviewerId === null
								? null
								: {
										reviewId: standing.id,
										sentAt: standing.unifiedApprovedAt ? shortDate(parseDbTimestamp(standing.unifiedApprovedAt)) : null,
									},
					}
				: null,
			demoVideoUrl: demo,
			extraNotes: row.extraNotes,
			failureHowToFix: row.failureHowToFix,
			failureWhatBroke: row.failureWhatBroke,
			fundingCapUsd: row.fundingCapUsd,
			fundingDeclined: row.fundingDeclined,
			hoursLocked,
			id: row.id,
			imageUrls: [...(cover ? [cover] : []), ...attachments],
			kind: row.phase === Phase.DESIGN ? "design" : "build",
			notes: row.notes,
			onTime: row.onTime,
			partialFundingAccepted: row.partialFundingAccepted,
			requestedBomUsd: row.requestedBomUsd,
			resubmission: history.some(other => other.phase === row.phase && other.createdAt < row.createdAt),
			// The phase can be "approved" on the project while this row is a stale earlier hand-in, so decisions follow the project's own state, not just the row's.
			reviewable: status === "pending" && phaseStatus === PhaseStatus.in_review,
			status,
			submittedAt: shortDate(submittedAt),
			submittedAtMs: submittedAt.getTime(),
			submittedInWeek: row.submittedInWeek,
		},
		telescreen,
		tiers: TIERS.map(tier => ({ estimate: tier.estimate, grantUsd: tier.grantUsd, id: tier.id, name: tier.name })),
		timelineComments: timelineCommentRows.map(comment => ({
			authorId: comment.authorId,
			authorImage: avatarUrl(comment.author),
			authorName: displayName(comment.author, "A reviewer"),
			body: comment.body,
			createdAt: parseDbTimestamp(comment.createdAt).toISOString(),
			id: comment.id,
			targetId: comment.targetId,
			targetKind: comment.targetKind,
		})),
	}
}
