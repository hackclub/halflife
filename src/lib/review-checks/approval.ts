import "server-only"
import { createHash } from "node:crypto"
import { projectDisplayTitle } from "@/lib/config/program"
import { Phase, ReviewResult } from "@/lib/enums"
import { countsTowardJournalHours } from "@/lib/hours-rollup"
import db from "@/lib/prisma8"
import { DEFLATION_PROMPT_VERSION } from "@/lib/review-checks/deflation-prompt"
import { FEATURES_PROMPT_VERSION } from "@/lib/review-checks/features-prompt"
import { LAPSE_PROMPT_VERSION } from "@/lib/review-checks/lapse-prompt"
import { reviewImageKeys } from "@/lib/review-platform/missing-images"
import { parseDbTimestamp } from "@/lib/time"

export interface Recording {
	/** Its Lapse id, or its address for one without. */
	id: string
	/** Real time recorded, not the video's length. */
	seconds: number
	url: string | null
}

export interface ApprovalEntry {
	body: string
	claimedSeconds: number
	date: string
	hoursApproved: number | null
	hoursClaimed: number
	id: string
	/** Our own uploads only: an outside picture is never fetched. */
	imageKeys: string[]
	note: string | null
	recordings: Recording[]
	title: string
}

/** A design approval as the checks read it: the project and its journal as they stood when the reviewer approved. */
export interface Approval {
	approvedAt: Date
	changesSinceLast: string | null
	coverImageKey: string | null
	description: string
	entries: ApprovalEntry[]
	githubRepo: string | null
	makerId: string
	projectId: string
	reviewId: string
	starterProjectId: string | null
	submissionId: string
	submittedAt: string
	title: string
}

/** The approval, or null for a build or anything that isn't a standing approval: only designs are drafted, as on Fabricate. */
export async function designApproval(reviewId: string): Promise<Approval | null> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.select("createdAt", "id", "invalidated", "result")
		.include("submission", handIn =>
			handIn
				.select("changesSinceLast", "createdAt", "id", "phase")
				.include("themeProject", owner =>
					owner.select(
						"coverImageKey",
						"deletedAt",
						"description",
						"githubRepo",
						"id",
						"starterProjectId",
						"theme",
						"title",
						"userId",
					),
				),
		)
		.first()
	const submission = review?.submission
	const project = submission?.themeProject
	if (!review || !submission || !project || project.deletedAt) return null
	if (review.invalidated || review.result !== ReviewResult.APPROVED || submission.phase !== Phase.DESIGN) return null

	const approvedAt = parseDbTimestamp(review.createdAt)
	const origin = process.env.S3_PUBLIC_URL ?? ""
	const sessions = await db.orm.public.WorkSession.where({
		deletedAt: null,
		phase: Phase.DESIGN,
		themeProjectId: project.id,
	})
		.include("media", media => media.orderBy(row => row.sortOrder.asc()))
		.include("timelapses", timelapses => timelapses.orderBy(row => row.createdAt.asc()))
		.orderBy(session => session.createdAt.asc())
		.all()
	const entries = sessions
		// An entry tracked by Hackatime carries no hours of its own to deflate.
		.filter(session => countsTowardJournalHours(session) && parseDbTimestamp(session.createdAt) <= approvedAt)
		.map(
			(session): ApprovalEntry => ({
				body: session.content ?? "",
				claimedSeconds: Math.round(session.hoursClaimed * 3600),
				date: session.effectiveDate ?? session.createdAt.slice(0, 10),
				hoursApproved: session.hoursApproved,
				hoursClaimed: session.hoursClaimed,
				id: session.id,
				imageKeys: reviewImageKeys(
					session.content,
					session.media.map(media => media.objectKey),
					origin,
				),
				note: session.reviewComments,
				recordings: session.timelapses.flatMap(timelapse => {
					const id = timelapse.externalId ?? timelapse.playbackUrl
					return id ? [{ id, seconds: timelapse.coveredSeconds ?? 0, url: timelapse.playbackUrl }] : []
				}),
				title: session.title.trim(),
			}),
		)
		.toSorted((a, b) => a.date.localeCompare(b.date))
	return {
		approvedAt,
		changesSinceLast: submission.changesSinceLast,
		coverImageKey: project.coverImageKey,
		description: project.description ?? "",
		entries,
		githubRepo: project.githubRepo,
		makerId: project.userId,
		projectId: project.id,
		reviewId: review.id,
		starterProjectId: project.starterProjectId,
		submissionId: submission.id,
		submittedAt: submission.createdAt,
		title: projectDisplayTitle(project),
	}
}

const digest = (...parts: (string | number)[]): string => createHash("sha256").update(parts.join("\n")).digest("hex")

/** One per hand-in: it reads the design as approved. */
export const featuresDigest = (approval: Approval): string =>
	digest(FEATURES_PROMPT_VERSION, approval.submissionId, approval.githubRepo ?? "")

/** Keyed by what the maker wrote, so swapping the deflation in doesn't make the draft stale. */
export const deflationDigest = (approval: Approval): string =>
	digest(
		DEFLATION_PROMPT_VERSION,
		approval.submissionId,
		...approval.entries.map(entry =>
			JSON.stringify([
				entry.id,
				entry.claimedSeconds,
				entry.date,
				entry.title,
				entry.body,
				entry.imageKeys,
				entry.recordings.map(recording => recording.id),
			]),
		),
	)

/** A recording never changes, so each is watched once for a project. */
export const watchDigest = (recordingId: string): string => digest(LAPSE_PROMPT_VERSION, recordingId)

/** Every recording in the journal with the first entry that links it. */
export function recordingsOf(approval: Approval): { entry: ApprovalEntry; recording: Recording }[] {
	const seen = new Set<string>()
	return approval.entries.flatMap(entry =>
		entry.recordings.flatMap(recording => {
			if (seen.has(recording.id)) return []
			seen.add(recording.id)
			return [{ entry, recording }]
		}),
	)
}

/** The maker's text without its picture links, cut to `max` characters with its line breaks kept. */
export function plainBody(text: string, max: number): string {
	const plain = text.replaceAll(/!\[[^\]]*\]\([^)]*\)/g, "[image]").trim()
	return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

const pad = (n: number): string => String(n).padStart(2, "0")

/** Seconds as the prompts write a length: `1h 05m`. */
export function lengthOf(seconds: number): string {
	const minutes = Math.round(seconds / 60)
	return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m` : `${minutes}m`
}

/** Seconds as the prompts write a moment in a recording: `1:05:30`. */
export function clockOf(seconds: number): string {
	const whole = Math.trunc(seconds)
	return `${Math.floor(whole / 3600)}:${pad(Math.floor((whole % 3600) / 60))}:${pad(whole % 60)}`
}
