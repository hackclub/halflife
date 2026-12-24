import "server-only"
import { YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { MAX_SCREENSHOTS, parseUnifiedOverrides, UNIFIED_EDITABLE } from "@/lib/airtable/unified-overrides"
import { hasBuildFailureWriteup, projectDisplayTitle } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewResult } from "@/lib/enums"
import { isHackatimeBanned } from "@/lib/hackatime"
import db from "@/lib/prisma8"
import { readmeImageUrls, signedGithubAttachments } from "@/lib/repo-checks"
import type { UnifiedReviewDetail } from "@/lib/review-platform/types"
import { airtableProblem, approvalJustification, generatedValues } from "@/lib/review-platform/unified-generated"
import { unifiedNotesFor } from "@/lib/review-platform/unified-notes"
import { type UnifiedQueueFilters, unifiedQueueFast } from "@/lib/review-platform/unified-queue"
import { shortStamp } from "@/lib/review-platform/unified-shared"
import { getSlackUserName } from "@/lib/site/slack"
import { publicUrlFor } from "@/lib/uploads/r2"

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
			handIn.include("themeProject", owned =>
				owned.include("user", user => user.select("displayName", "hackatimeUserId", "id", "name", "slackId")),
			),
		)
		.first()
	const submission = review?.submission
	const project = submission?.themeProject
	const maker = project?.user
	if (!review || !submission || !project || !maker || project.deletedAt) return null
	if (review.invalidated || review.result !== ReviewResult.APPROVED || review.reviewerId === null) return null
	if (project.userId === viewerId) return null

	const [generated, options, problem, queue, designSentAt, reviewerSlackName, notes, hackatimeBanned] =
		await Promise.all([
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
			isHackatimeBanned(maker),
		])
	const overrides = parseUnifiedOverrides(review.unifiedOverrides)
	const screenshots = overrides.screenshots ?? generated.screenshots
	const pickable = [...new Set([...screenshots, ...generated.screenshots, ...options])]
	const screenshotPreviews = await signedGithubAttachments(project.githubRepo, pickable).catch((err: unknown) => {
		console.warn("[unified] README attachments unsigned:", err)
		return {}
	})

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
		hackatimeBanned: hackatimeBanned === true,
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
		screenshotOptions: pickable,
		screenshotPreviews,
		screenshots,
		sent: review.unifiedApprovedAt
			? { at: shortStamp(review.unifiedApprovedAt), by: displayName(review.unifiedApprovedBy) }
			: null,
		submissionId: submission.id,
		tier: review.tierOverride ?? review.frozenTier,
		total: queue?.length ?? 0,
	}
}
