import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { type BomLine, bomLockReason, listBom } from "@/lib/bom"
import { THEMES, WARMUP_WEEK_ID } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { type HoursSource, Phase, PhaseStatus, PostStatus, type ReviewPass, ReviewResult } from "@/lib/enums"
import type { FundingState } from "@/lib/funding-state"
import { designFundingDetail, designFundingStates } from "@/lib/funding-state-queries"
import { makerRecordings, rollUpHours } from "@/lib/hours"
import { countsTowardJournalHours, finiteHours, growthSinceReview, journalHoursOf } from "@/lib/hours-rollup"
import { lapseTimelapseUrl } from "@/lib/lapse"
import { round2 } from "@/lib/money"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db from "@/lib/prisma8"
import { projectDescriptionLockReason, projectEditLockReason } from "@/lib/program"
import { deleteBlockReason } from "@/lib/project-delete"
import { getRepoSyncState, type RepoSyncState } from "@/lib/repo-sync"
import { submissionBudget } from "@/lib/resubmissions"
import { approvalStage, isProvisionalApproval } from "@/lib/review-state"
import { withFields } from "@/lib/rows"
import { type ProjectThumbnail, projectThumbnail } from "@/lib/thumbnail"
import { DAY_MS, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * Everything the project page shows that the trail's store does not carry: the timeline with its media, the parts list and the cover.
 *
 * The store knows a session happened and how long it was, which is all the trail needs. The project page is the full record – the timelapses behind each entry, the reels themselves, when each week was handed in and what the reviewer said – so it reads the rows directly rather than widening a snapshot every other page has to download.
 */

export interface TimelineLapse {
	coveredSeconds: number | null
	/** Where to watch it: Lapse's own page, or the uploaded file. */
	href: string | null
	id: string
	thumbnailUrl: string | null
}

export type TimelineItem =
	| {
			kind: "session"
			id: string
			at: number
			phase: Phase
			hours: number
			/** What a reviewer accepted, when it differs from the claim. */
			approvedHours: number | null
			body: string
			lapses: TimelineLapse[]
	  }
	| {
			kind: "reel"
			id: string
			at: number
			caption: string
			videoUrl: string | null
			thumbnailUrl: string | null
			/** Posted but not in the feed yet, or taken out of it. */
			status: PostStatus
	  }
	| {
			kind: "submitted"
			id: string
			at: number
			phase: Phase
	  }
	| {
			kind: "reviewed"
			id: string
			at: number
			phase: Phase
			result: ReviewResult
			comments: string | null
	  }

/** One message in a dispute thread, from the maker who raised it or a reviewer answering. */
export interface DisputeMessage {
	/** Epoch ms. */
	at: number
	body: string
	/** A reviewer wrote it, as opposed to the maker who raised the dispute. */
	fromReviewer: boolean
	id: string
	/** The reviewing author's user id, so a reviewer surface can link the name to their profile. Null for the maker's own messages and where no author was loaded. */
	reviewerId?: string | null
	/** The reviewer's profile picture, on reviewer surfaces. */
	reviewerImage?: string | null
	/** The reviewer's name, for the review console only. The maker's page never gets it, so a maker sees "A reviewer". */
	reviewerName?: string | null
}

/** A maker's dispute on a phase's latest decision, with the thread under it. */
export interface PhaseDispute {
	/** Epoch ms. */
	at: number
	id: string
	/** The maker who raised it, so a reviewer surface can name (and link) them instead of saying "The maker". */
	makerId?: string | null
	makerImage?: string | null
	makerName?: string | null
	messages: DisputeMessage[]
	/** The maker's opening words. */
	note: string
	/** How a reviewer ended it, or null while it is still open. */
	outcome: "upheld" | "stood" | "superseded" | "returned" | null
	/** Epoch ms, or null while open. */
	resolvedAt: number | null
	/** Who closed it, for a reviewer surface to name (and link) in the outcome line. The maker's page never shows the name. */
	resolvedById?: string | null
	resolvedByImage?: string | null
	resolvedByName?: string | null
}

/** One phase's review state, for the block above the repo checks. */
export interface PhaseReview {
	/** Hours the reviewer approved, once decided. Null until then. */
	approvedHours: number | null
	/** Hours the maker claimed for the phase: journal entries plus linked Hackatime time, before reviewer cuts. */
	claimedHours: number
	/** The reviewer's note on the latest decision, if any. */
	comments: string | null
	/** The maker's dispute on the latest decision, with its thread, if they raised one. */
	dispute: PhaseDispute | null
	/** Hours cut at the entry level so far (sessions and links a reviewer put explicit hours on), before any final override. Shown while no decision has frozen a total. */
	entryDeflatedHours: number
	/** The issued grant card's amount, in cents, when a card in a funded status stands. Null otherwise. */
	fundingAmountCents: number | null
	/**
	 * Whether the grant is in a live CSV export batch to HCB, with no funded card standing yet.
	 *
	 * Exported is not issued: the file counting as paid is our side of the fence, and HCB confirming is theirs. Said as its own stage so the wait reads as in-flight rather than untouched.
	 */
	fundingExportPending: boolean
	/** When that card was issued, epoch ms. Null with the amount. */
	fundingIssuedAt: number | null
	/** Coins the unspent part of a returned card comes back as, when it hands back more than a whole coin. Null otherwise. */
	fundingReturnCoins: number | null
	/** Whether those return coins are already in the balance (a grant-return ledger row stands for this project). */
	fundingReturnPaid: boolean
	/** Where an approved design's money stands. Only the design phase carries one, and only with a grant to wait on. */
	fundingState: FundingState | null
	/**
	 * Whether the design is approved with a grant but its funding stage could not be read – the unified check failed and no issued card stands.
	 *
	 * Said outright rather than showing nothing: a vanished chip reads as "no funding coming", which is the opposite of the wait the maker is in.
	 */
	fundingStatusUnknown: boolean
	phase: Phase
	/**
	 * Whether a reviewer has already approved this hand-in at T1 while the phase still reads in review, held for an admin's final check at T2.
	 *
	 * The phase status alone cannot tell that from a fresh hand-in awaiting its first review, and a maker told only "in review" reads a decided approval as weeks of nothing happening.
	 */
	provisionalApproval: boolean
	/** When that T1 approval landed, epoch ms. Null unless {@link PhaseReview.provisionalApproval}. */
	provisionalAt: number | null
	/**
	 * How many projects have a hand-in still waiting in the review queue, this one included.
	 *
	 * The count of unresolved hand-ins' projects, not this hand-in's place among them (see `queueLabel`). Null unless the latest hand-in is itself still waiting in that queue: a phase held for T2 has left it, resolved, and a decided phase has no place in it.
	 */
	queueTotal: number | null
	/** When it was decided, epoch ms. */
	reviewedAt: number | null
	status: PhaseStatus
	/**
	 * How many submissions this phase may make in all, and how many it has used. Both are read from the submissions so the page cannot disagree with the gate.
	 */
	submissionLimit: number
	submissionsUsed: number
	/** When the latest submission for this phase was handed in, epoch ms. */
	submittedAt: number | null
	/** Whole days the latest hand-in has been waiting, while the phase is in review. Null otherwise. */
	waitingDays: number | null
}

export interface ProjectPageData {
	bom: BomLine[]
	/** Why the parts list cannot change, or null when it can. */
	bomLocked: string | null
	/** The order's tax and shipping total – a fixed line of the BOM, zero until set. */
	bomTaxShippingUsd: number
	/** The thumbnail the maker chose, if any. */
	coverImageUrl: string | null
	/** Why the project cannot be deleted, or null when it can. */
	deleteBlocked: string | null
	/** Why the description alone cannot change, or null when it can. */
	descriptionLocked: string | null
	/** Why the project's own fields cannot change, or null when they can. */
	editLocked: string | null
	/** What stands in until they choose one: a journal image, then a reel frame. */
	fallbackThumbnail: ProjectThumbnail | null
	/** The phase handed in and waiting for a reviewer, which can be taken back. */
	inReview: Phase | null
	/** The phases that have left draft, for the review-state block. */
	phases: PhaseReview[]
	/** Whether a phase was rejected, which turns the delete into a wipe: the project goes, and the week can be started over. */
	rejected: boolean
	/** Whether devlogs and the parts list are mirrored into the repo, and where. */
	repoSync: RepoSyncState
	timeline: TimelineItem[]
}

/** One session row as these queries read it: timestamps already parsed to Dates. */
export interface ProjectSessionRow {
	content: string | null
	createdAt: Date
	hoursApproved: number | null
	hoursClaimed: number
	hoursSource: HoursSource
	id: string
	phase: Models.public_WorkSession["phase"]
	timelapses: {
		coveredSeconds: number | null
		externalId: string | null
		id: string
		playbackUrl: string | null
		thumbnailUrl: string | null
	}[]
	title: string
}

/** One post row as these queries read it: timestamps already parsed to Dates. */
export interface ProjectPostRow {
	caption: string
	createdAt: Date
	id: string
	objectKey: string
	publishedAt: Date | null
	status: Models.public_Post["status"]
	thumbnailKey: string | null
}

function sessionItem(s: ProjectSessionRow): TimelineItem {
	return {
		approvedHours: s.hoursApproved !== null && s.hoursApproved !== s.hoursClaimed ? s.hoursApproved : null,
		at: s.createdAt.getTime(),
		body: s.content ?? s.title,
		hours: s.hoursClaimed,
		id: s.id,
		kind: "session",
		lapses: s.timelapses.map(t => ({
			coveredSeconds: t.coveredSeconds,
			href: t.externalId ? lapseTimelapseUrl(t.externalId) : t.playbackUrl,
			id: t.id,
			thumbnailUrl: t.thumbnailUrl,
		})),
		phase: s.phase,
	}
}

function reelItem(p: ProjectPostRow): TimelineItem {
	return {
		at: (p.publishedAt ?? p.createdAt).getTime(),
		caption: p.caption,
		id: p.id,
		kind: "reel",
		status: p.status,
		thumbnailUrl: publicUrlFor(p.thumbnailKey),
		videoUrl: publicUrlFor(p.objectKey),
	}
}

/** The project's timeline: entries and reels, with each hand-in as its submitted and reviewed moments, newest first. */
function buildTimeline(project: {
	buildReviewComments: string | null
	buildStatus: PhaseStatus
	designReviewComments: string | null
	designStatus: PhaseStatus
	posts: readonly ProjectPostRow[]
	submissions: readonly {
		createdAt: Date
		id: string
		phase: Phase
		resolvedAt: Date | null
		resolvedResult: ReviewResult | null
	}[]
	workSessions: readonly ProjectSessionRow[]
}): TimelineItem[] {
	const timeline: TimelineItem[] = [...project.workSessions.map(sessionItem), ...project.posts.map(reelItem)]

	// A resolved submission is two moments – handed in, then decided – and the gap between them is part of the story. Only the latest decision per phase has comments on the project row, so older ones are shown without them.
	const latestResolved = new Map<Phase, string>()
	for (const sub of [...project.submissions].toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
		timeline.push({ at: sub.createdAt.getTime(), id: `${sub.id}-in`, kind: "submitted", phase: sub.phase })
		if (sub.resolvedAt && sub.resolvedResult) latestResolved.set(sub.phase, sub.id)
	}
	for (const sub of project.submissions) {
		if (!sub.resolvedAt || !sub.resolvedResult) continue
		// A T1 approval held for T2 resolves the hand-in but leaves the phase in_review: it is not an approval until T2 applies it.
		const status = sub.phase === Phase.DESIGN ? project.designStatus : project.buildStatus
		if (sub.resolvedResult === ReviewResult.APPROVED && status === PhaseStatus.in_review) continue
		const latest = latestResolved.get(sub.phase) === sub.id
		timeline.push({
			at: sub.resolvedAt.getTime(),
			comments: latest
				? sub.phase === Phase.DESIGN
					? project.designReviewComments
					: project.buildReviewComments
				: null,
			id: `${sub.id}-out`,
			kind: "reviewed",
			phase: sub.phase,
			result: sub.resolvedResult,
		})
	}

	return timeline.toSorted((a, b) => b.at - a.at || b.id.localeCompare(a.id))
}

/**
 * The phase handed in and waiting for a reviewer, which can be taken back.
 *
 * The build is the later hand-in, so when both are in review it is the one to withdraw: withdrawing the design under a build in review leaves a build the design-first rule refuses. Only a phase with an open hand-in can be withdrawn: one whose approval is held for T2 has a resolved submission, and its decision is not the maker's to take back.
 */
function withdrawablePhase(project: {
	buildStatus: PhaseStatus
	designStatus: PhaseStatus
	submissions: readonly { phase: Phase; resolvedAt: Date | null }[]
}): Phase | null {
	const hasOpenSubmission = (phase: Phase): boolean =>
		project.submissions.some(submission => submission.phase === phase && submission.resolvedAt === null)
	return project.buildStatus === PhaseStatus.in_review && hasOpenSubmission(Phase.BUILD)
		? Phase.BUILD
		: project.designStatus === PhaseStatus.in_review && hasOpenSubmission(Phase.DESIGN)
			? Phase.DESIGN
			: null
}

/** One phase's review state for the block above the repo checks: claimed vs approved hours, submission budget, and any dispute on the latest decision. */
function phaseReviewFor(
	project: {
		approvedHours: number | null
		buildReviewComments: string | null
		buildReviewedAt: Date | null
		buildStatus: PhaseStatus
		designApprovedHours: number | null
		designReviewComments: string | null
		designReviewedAt: Date | null
		designStatus: PhaseStatus
		hackatimeLinks: readonly {
			cachedSeconds: number | null
			claimedSecondsAtReview?: number | null
			hoursApproved: number | null
			phase: Phase
		}[]
		/** How many projects have a hand-in still waiting in the review queue. */
		queueTotal: number
		/** When this page was read, epoch ms – the "now" a waiting hand-in's age is counted against. */
		now: number
		submissions: readonly {
			createdAt: Date
			id: string
			uncounted: boolean
			dispute: {
				createdAt: Date
				id: string
				messages: readonly { body: string; createdAt: Date; fromReviewer: boolean; id: string }[]
				note: string
				outcome: PhaseDispute["outcome"]
				resolvedAt: Date | null
				resolvedById: string | null
			} | null
			phase: Phase
			resolvedAt: Date | null
			reviews: readonly {
				createdAt: Date
				invalidated: boolean
				pass: ReviewPass
				result: ReviewResult
				reviewerId: string | null
				unifiedApprovedAt: Date | null
			}[]
		}[]
		workSessions: readonly ProjectSessionRow[]
	},
	phase: Phase,
	designFunding: FundingState | null,
	userId: string,
	/** The design's issued card and unreadable-stage flag, from the one card read in `getProjectPage`. Design only, like `designFunding`. */
	fundingDetail: {
		amountCents: number | null
		exportPending: boolean
		issuedAt: number | null
		returnCoins: number | null
		returnPaid: boolean
		unknown: boolean
	},
): PhaseReview {
	const isDesign = phase === Phase.DESIGN
	const status = isDesign ? project.designStatus : project.buildStatus
	const budget = submissionBudget(project.submissions, phase)
	// The newest hand-in, by the queue's own order (handed in, then id), so the submitted-at below names the same row the queue would.
	const latestSubmission =
		project.submissions
			.filter(s => s.phase === phase)
			.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))[0] ?? null
	const latest = latestSubmission?.createdAt ?? null
	// A T1 approval held for T2 leaves the submission resolved and the phase in_review, so the status alone would call a decided hand-in an untouched one. The reviews are read in the same shape the T2 queue's own test takes, timestamps as ISO strings included.
	const reviews = project.submissions
		.filter(s => s.phase === phase)
		.flatMap(s =>
			s.reviews.map(review => ({
				...review,
				unifiedApprovedAt: review.unifiedApprovedAt?.toISOString() ?? null,
			})),
		)
	const provisionalApproval = isProvisionalApproval(status, reviews)
	const provisionalAt = provisionalApproval
		? (reviews
				.filter(review => !review.invalidated && approvalStage(review) === "T1")
				.reduce<Date | null>((at, review) => (!at || review.createdAt > at ? review.createdAt : at), null)
				?.getTime() ?? null)
		: null
	const disputed = project.submissions
		.filter(s => s.phase === phase && Boolean(s.dispute))
		.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.dispute
	// What the maker claimed, before any reviewer cut: journal entries at their claimed hours (a HACKATIME_TRACKED entry claims nothing – its time arrives through the link) plus linked Hackatime time at its cached total. The frozen total below already folds in every reviewer cut, so the gap between the two is the deflation.
	const claimedHours = round2(
		project.workSessions
			.filter(s => s.phase === phase && countsTowardJournalHours(s))
			.reduce((n, s) => n + finiteHours(s.hoursClaimed), 0)
			+ project.hackatimeLinks.filter(l => l.phase === phase).reduce((n, l) => n + (l.cachedSeconds ?? 0) / 3600, 0),
	)
	const approvedHours = isDesign ? (project.designApprovedHours ?? null) : (project.approvedHours ?? null)
	// Entry-level cuts so far, before any final override: a session or link a reviewer put explicit hours on. A HACKATIME_TRACKED entry claims nothing, so it cannot be cut either.
	const entryDeflatedHours = round2(
		project.workSessions
			.filter(s => s.phase === phase && countsTowardJournalHours(s) && s.hoursApproved !== null)
			.reduce((n, s) => n + (finiteHours(s.hoursClaimed) - journalHoursOf(s)), 0)
			+ project.hackatimeLinks
				.filter(l => l.phase === phase && l.hoursApproved !== null)
				.reduce((n, l) => n + hoursCutFrom(l), 0),
	)
	return {
		approvedHours,
		claimedHours,
		comments: isDesign ? project.designReviewComments : project.buildReviewComments,
		dispute: disputed
			? {
					at: disputed.createdAt.getTime(),
					id: disputed.id,
					makerId: userId,
					makerImage: null,
					makerName: null,
					messages: disputed.messages.map(m => ({
						at: m.createdAt.getTime(),
						body: m.body,
						fromReviewer: m.fromReviewer,
						id: m.id,
					})),
					note: disputed.note,
					outcome: disputed.outcome,
					resolvedAt: disputed.resolvedAt?.getTime() ?? null,
					resolvedById: disputed.resolvedById ?? null,
					resolvedByImage: null,
					resolvedByName: null,
				}
			: null,
		entryDeflatedHours,
		fundingAmountCents: isDesign ? fundingDetail.amountCents : null,
		fundingExportPending: isDesign ? fundingDetail.exportPending : false,
		fundingIssuedAt: isDesign ? fundingDetail.issuedAt : null,
		fundingReturnCoins: isDesign ? fundingDetail.returnCoins : null,
		fundingReturnPaid: isDesign ? fundingDetail.returnPaid : false,
		fundingState: isDesign ? designFunding : null,
		fundingStatusUnknown: isDesign ? fundingDetail.unknown : false,
		phase,
		provisionalApproval,
		provisionalAt,
		queueTotal: latestSubmission && latestSubmission.resolvedAt === null ? project.queueTotal : null,
		reviewedAt: (isDesign ? project.designReviewedAt : project.buildReviewedAt)?.getTime() ?? null,
		status,
		submissionLimit: budget.limit,
		submissionsUsed: budget.used,
		submittedAt: latest?.getTime() ?? null,
		waitingDays:
			status === PhaseStatus.in_review && latest
				? Math.max(0, Math.floor((project.now - latest.getTime()) / DAY_MS))
				: null,
	}
}

export async function getProjectPage(userId: string, id: string): Promise<ProjectPageData | null> {
	const fetched = await db.orm.public.ThemeProject.where({ deletedAt: null, id, userId })
		.select(
			"approvedHours",
			"bomTaxShippingUsd",
			"buildReviewComments",
			"buildReviewedAt",
			"buildStatus",
			"coverImageKey",
			"designApprovedHours",
			"designReviewComments",
			"designReviewedAt",
			"designStatus",
			"grantEmittedAt",
			"grantUsd",
			"id",
			"tier",
		)
		.include("hackatimeLinks", links =>
			links.select("cachedSeconds", "claimedSecondsAtReview", "hoursApproved", "phase", "reviewedAt"),
		)
		.include("posts", posts =>
			posts
				.select("caption", "createdAt", "id", "objectKey", "publishedAt", "status", "thumbnailKey")
				// Their own reels, including one a moderator took out of the feed – the author still sees those, as the feed's own rule has it.
				.where({ deletedAt: null, userId })
				.where(post => post.status.neq(PostStatus.REMOVED)),
		)
		.include("submissions", submissions =>
			submissions
				.select("createdAt", "id", "phase", "resolvedAt", "resolvedResult", "uncounted")
				.include("reviews", reviews =>
					reviews.select("createdAt", "invalidated", "pass", "result", "reviewerId", "unifiedApprovedAt"),
				)
				.include("dispute", dispute =>
					dispute
						.select("createdAt", "id", "note", "outcome", "resolvedAt", "resolvedById")
						.include("messages", messages =>
							messages.select("body", "createdAt", "fromReviewer", "id").orderBy(message => message.createdAt.asc()),
						),
				),
		)
		.include("workSessions", sessions =>
			sessions
				.select(
					"content",
					"createdAt",
					"hoursApproved",
					"hoursClaimed",
					"hoursSource",
					"id",
					"phase",
					"reviewedAt",
					"title",
				)
				.where({ deletedAt: null })
				.include("timelapses", timelapse =>
					timelapse
						.select("coveredSeconds", "externalId", "id", "playbackUrl", "thumbnailUrl")
						.orderBy(t => t.createdAt.asc()),
				),
		)
		.first()
	if (!fetched) return null

	// How many projects have a hand-in still waiting in the review queue, so a waiting phase can be told the queue's size. Its own place in the queue is not said (see `queueLabel`), and the queue itself stays the reviewers' surface.
	const pending = await db.orm.public.PhaseSubmission.where(submission => submission.resolvedAt.isNull())
		.select("themeProjectId")
		.all()
	const queueTotal = new Set(pending.map(submission => submission.themeProjectId)).size

	// Prisma 8 reads timestamps as PostgreSQL text; everything below works in Dates.
	const project = {
		...fetched,
		buildReviewedAt: parseNullableTimestamp(fetched.buildReviewedAt),
		designReviewedAt: parseNullableTimestamp(fetched.designReviewedAt),
		grantEmittedAt: parseNullableTimestamp(fetched.grantEmittedAt),
		hackatimeLinks: hidePendingCuts(fetched.hackatimeLinks, () => fetched),
		now: Date.now(),
		posts: fetched.posts.map(
			(post): ProjectPostRow =>
				withFields(post, {
					createdAt: parseDbTimestamp(post.createdAt),
					publishedAt: parseNullableTimestamp(post.publishedAt),
				}),
		),
		queueTotal,
		submissions: fetched.submissions.map(submission => ({
			...submission,
			createdAt: parseDbTimestamp(submission.createdAt),
			dispute: submission.dispute
				? {
						...submission.dispute,
						createdAt: parseDbTimestamp(submission.dispute.createdAt),
						messages: submission.dispute.messages.map(message => ({
							...message,
							createdAt: parseDbTimestamp(message.createdAt),
						})),
						resolvedAt: parseNullableTimestamp(submission.dispute.resolvedAt),
					}
				: null,
			resolvedAt: parseNullableTimestamp(submission.resolvedAt),
			reviews: submission.reviews.map(review => ({
				...review,
				createdAt: parseDbTimestamp(review.createdAt),
				unifiedApprovedAt: parseNullableTimestamp(review.unifiedApprovedAt),
			})),
		})),
		workSessions: hidePendingCuts(fetched.workSessions, () => fetched).map(
			(session): ProjectSessionRow => withFields(session, { createdAt: parseDbTimestamp(session.createdAt) }),
		),
	}

	const inReview = withdrawablePhase(project)

	const designFunding = (await designFundingStates([project])).get(project.id) ?? null

	const fundingDetail = await designFundingDetail(
		{ designStatus: project.designStatus, grantUsd: project.grantUsd, id: project.id, tier: fetched.tier },
		designFunding,
	)

	// Both phases, in order, but only the ones that have left draft – a fresh project's page should not carry a "not started" row for each week.
	const phases: PhaseReview[] = ([Phase.DESIGN, Phase.BUILD] as const)
		.map(phase => phaseReviewFor(project, phase, designFunding, userId, fundingDetail))
		.filter(p => p.status !== PhaseStatus.draft || p.submittedAt !== null)

	return {
		bom: await listBom(project.id),
		bomLocked: bomLockReason(project),
		bomTaxShippingUsd: project.bomTaxShippingUsd ?? 0,
		coverImageUrl: publicUrlFor(project.coverImageKey),
		deleteBlocked: await deleteBlockReason(project),
		descriptionLocked: projectDescriptionLockReason(project),
		editLocked: projectEditLockReason(project),
		fallbackThumbnail: projectThumbnail(
			null,
			project.workSessions,
			project.posts.map(p => ({
				createdAt: p.createdAt,
				thumbnailUrl: publicUrlFor(p.thumbnailKey),
				videoUrl: publicUrlFor(p.objectKey),
			})),
		),
		inReview,
		phases,
		rejected: project.designStatus === PhaseStatus.rejected || project.buildStatus === PhaseStatus.rejected,
		repoSync: await getRepoSyncState(project.id, userId),
		timeline: buildTimeline(project),
	}
}

/**
 * Someone else's project, as Explore's "See more" opens it.
 *
 * Only what is already public elsewhere: the entries Explore shows, the reels the Doomscroller shows (published ones – a hidden or processing reel is nobody's business but its author's), and the project's name, picture and repo link. No parts list, no repo checks, no review comments, no submissions: those are between the maker and their reviewer. Author by display name only, as lib/queries/community has it.
 */
export interface PublicProjectData {
	author: string
	/** The author's user id, so their name can open their profile. */
	authorId: string
	description: string
	/** The project's own repo link, as the maker saved it, or null until they add one. */
	githubRepo: string | null
	/** What the project is worth, on the same accounting as the owner's page and their profile. */
	hours: number
	id: string
	/**
	 * The same total, split the way it is decided: one design hand-in and one build hand-in, each with what the maker has logged and whether a reviewer has signed it off. A project's headline figure spans both weeks and, until both are decided, is mostly claims – which is the number that reads as though it were approved.
	 */
	phaseHours: { approvedHours: number | null; handsIn: boolean; hours: number; phase: "design" | "build" }[]
	thumbnail: ProjectThumbnail | null
	timeline: TimelineItem[]
	title: string
	/** 1-based design week the theme runs in, or 0 for a warm-up project. */
	weekId: number
}

/** A dispute still waiting on a reviewer, as the public project page offers the way back to it. */
export interface ProjectOpenDispute {
	phase: Phase
	/** The review console page that carries the thread. */
	submissionId: string
}

/**
 * The open disputes on a project, if there are any.
 *
 * Read only for a reviewer looking at someone else's project: the review console is where a dispute is answered, so the project page needs each submission id to open it. The maker's own page already carries the threads themselves and never calls this.
 */
export async function getOpenDisputesForProject(projectId: string): Promise<ProjectOpenDispute[]> {
	const submissions = await db.orm.public.PhaseSubmission.where({ themeProjectId: projectId })
		.where(submission => submission.dispute.some(dispute => dispute.resolvedAt.isNull()))
		.orderBy(submission => submission.createdAt.asc())
		.select("id", "phase")
		.all()
	return submissions.map(submission => ({ phase: submission.phase, submissionId: submission.id }))
}

export async function getPublicProjectPage(id: string): Promise<PublicProjectData | null> {
	const fetched = await db.orm.public.ThemeProject.where({ deletedAt: null, id })
		.select(
			"approvedHours",
			"buildStatus",
			"coverImageKey",
			"description",
			"designApprovedHours",
			"designStatus",
			"githubRepo",
			"id",
			"namedAt",
			"theme",
			"title",
		)
		.include("posts", posts =>
			posts
				.select("caption", "createdAt", "id", "objectKey", "publishedAt", "status", "thumbnailKey")
				.where({ deletedAt: null, status: PostStatus.PUBLISHED }),
		)
		.include("hackatimeLinks", links =>
			links.select(
				"cachedOverlap",
				"cachedPairOverlap",
				"cachedSeconds",
				"claimedSecondsAtReview",
				"hackatimeProject",
				"hoursApproved",
				"phase",
				"reviewedAt",
			),
		)
		.include("submissions", submissions => submissions.select("createdAt", "phase"))
		.include("user", owner => owner.select("bannedAt", "displayName", "id", "name"))
		.include("workSessions", sessions =>
			sessions
				.select(
					"content",
					"createdAt",
					"hoursApproved",
					"hoursClaimed",
					"hoursSource",
					"id",
					"phase",
					"reviewedAt",
					"title",
				)
				.where({ deletedAt: null })
				.include("timelapses", timelapse =>
					timelapse
						.select(
							"coveredSeconds",
							"externalId",
							"hackatimeProject",
							"id",
							"playbackUrl",
							"recordedAt",
							"thumbnailUrl",
						)
						.orderBy(t => t.createdAt.asc()),
				),
		)
		.first()
	// A row nobody has started is a placeholder made at sign-up, not a project – the same test the trail uses when
	// it lists projects, rather than the analytics stamp: a submitted and approved project is started even if the
	// stamp never landed, and anyone holding a grant-card link to it should not land on "No such project".
	// A banned member's projects leave the public site with the rest of their trail, as their profile does, rather than staying readable by URL.
	if (!fetched?.user || fetched.user.bannedAt) return null
	const started =
		fetched.namedAt !== null
		|| Boolean(fetched.description?.trim())
		|| fetched.designStatus !== PhaseStatus.draft
		|| fetched.buildStatus !== PhaseStatus.draft
	if (!started) return null
	const workSessions = hidePendingCuts(fetched.workSessions, () => fetched)
	const hackatimeLinks = hidePendingCuts(fetched.hackatimeLinks, () => fetched)
	const { user, ...rest } = fetched
	const project = {
		...rest,
		posts: fetched.posts.map(
			(post): ProjectPostRow =>
				withFields(post, {
					createdAt: parseDbTimestamp(post.createdAt),
					publishedAt: parseNullableTimestamp(post.publishedAt),
				}),
		),
		user,
		workSessions: workSessions.map(
			(session): ProjectSessionRow => withFields(session, { createdAt: parseDbTimestamp(session.createdAt) }),
		),
	}

	// Every recording the owner holds under a Hackatime project name, on any project, phase or entry, so a link here is deduplicated against a clip journalled on another week exactly as it is on their own page.
	const recordings = await makerRecordings(db, user.id)

	// The same total the owner's page and their profile show. A visitor reading only the journal entries would see a
	// different number from the one beside the same project on the maker's profile, which is the discrepancy this answers.
	const phaseHours = (phase: Phase) =>
		rollUpHours(
			workSessions
				.filter(session => session.phase === phase)
				.map(session => ({
					hoursApproved: session.hoursApproved,
					hoursClaimed: session.hoursClaimed,
					hoursSource: session.hoursSource,
				})),
			hackatimeLinks.filter(link => link.phase === phase),
			phase === Phase.DESIGN ? fetched.designApprovedHours : fetched.approvedHours,
			recordings,
		).effectiveHours
	const hours = round2(phaseHours(Phase.DESIGN) + phaseHours(Phase.BUILD))
	const phaseApproved = (phase: Phase) =>
		(phase === Phase.DESIGN ? fetched.designApprovedHours : fetched.approvedHours) ?? null

	const themeIndex = THEMES.findIndex(t => t.id === project.theme)
	const timeline = [...project.workSessions.map(sessionItem), ...project.posts.map(reelItem)].toSorted(
		(a, b) => b.at - a.at || b.id.localeCompare(a.id),
	)

	return {
		author: displayName(project.user, "A maker"),
		authorId: project.user.id,
		description: project.description ?? "",
		githubRepo: project.githubRepo,
		hours,
		id: project.id,
		phaseHours: ([Phase.DESIGN, Phase.BUILD] as const).map(phase => ({
			approvedHours: phaseApproved(phase),
			handsIn: (phase === Phase.DESIGN ? fetched.designStatus : fetched.buildStatus) !== PhaseStatus.draft,
			hours: phaseHours(phase),
			phase: phase === Phase.DESIGN ? "design" : "build",
		})),
		thumbnail: projectThumbnail(
			publicUrlFor(project.coverImageKey),
			project.workSessions,
			project.posts.map(p => ({
				createdAt: p.createdAt,
				thumbnailUrl: publicUrlFor(p.thumbnailKey),
				videoUrl: publicUrlFor(p.objectKey),
			})),
		),
		timeline,
		title: project.title,
		weekId: themeIndex === -1 ? WARMUP_WEEK_ID : themeIndex + 1,
	}
}
