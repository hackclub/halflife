import "server-only"
import { ReviewPass, ReviewResult } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getProgramSettings, startOfDay } from "@/lib/program"
import { projectReviewState } from "@/lib/review-state"
import { parseDbTimestamp } from "@/lib/time"

export interface VerificationStat {
	label: string
	users: number
}

/**
 * How many accounts sit at each Hack Club Auth identity status.
 *
 * A breakdown rather than a single "verified" count, because the states either side of verified mean different things operationally: `needs_submission` is somebody mid-IDV who may yet be paid, `ineligible` is somebody who cannot be, and neither is simply "unverified".
 *
 * The status is HCA's own word, stored at each sign-in and submit by lib/hca-profile; a null is an account HCA has never answered for (a staff import nobody has signed in as, or an HCA that could not be reached).
 */
export async function getVerificationStats(): Promise<VerificationStat[]> {
	const rows = await db.orm.public.User.groupBy("verificationStatus").aggregate(group => ({
		count: group.count(),
	}))
	return rows
		.filter(row => row.count > 0)
		.map(row => ({
			label:
				row.verificationStatus === null
					? "Not asked"
					: (VERIFICATION_STATUS_LABELS[row.verificationStatus] ?? row.verificationStatus),
			users: row.count,
		}))
		.toSorted((a, b) => b.users - a.users)
}

/**
 * HCA's own words for the states it reports. An unknown one is shown verbatim rather than dropped, so a status HCA adds later still shows up instead of vanishing into a hole in the ring.
 */
const VERIFICATION_STATUS_LABELS: { [_: string]: string } = {
	ineligible: "Ineligible",
	needs_submission: "Needs submission",
	pending: "Pending",
	verified: "Verified",
}

export interface ReviewerResultStat {
	result: ReviewResult
	/** Distinct projects whose most recent live review is this one, written today. */
	today: number
	/** The same, across the whole program. */
	total: number
}

export interface ReviewerStats {
	/** One row per outcome, so the rows add up to the two figures above them. */
	byResult: ReviewerResultStat[]
	/** Distinct projects with a live review written today, program-timezone day. */
	reviewedToday: number
	/** Distinct projects carrying at least one live review. */
	reviewedTotal: number
}

/**
 * How much has been reviewed, mirrored locally so the overview answers it without opening Ari.
 *
 * Counted over live decisions only. A review an admin un-approved or Ari reverted is marked `invalidated`, and a row that no longer stands is not a decision the project still has – counting it would make the total only ever grow and leave it disagreeing with Ari after a revert. Only FINAL passes count: a FIRST-pass row is advisory and moves no status and no money (see the ReviewPass enum), so including it would credit a reviewer with a decision they did not make.
 *
 * A project counts once however many of its phases were reviewed. A project is reviewed at most twice, design then build, and the question here is how much has had attention rather than how many hand-ins landed; `getProjectReviewStatuses` counts each project in the one state its card shows, including the ones still waiting, so it is a different question again. This figure is deliberately different from that ring and from `getAdminCounters`'s "awaiting review". The breakdown attributes each project to its most recent live review so the three outcome rows always add up to the headline above them: a project whose design was approved and whose build came back for changes reads as changes requested, which is where it actually stands.
 *
 * "Today" is the program timezone's day, the same boundary the activity strip and streaks use, so a review that landed at 11pm New York counts the day the dashboard is on rather than the server's.
 *
 * Ari's decisions are included – they reach this table through the same `finalizeReview` a console reviewer calls, and leaving them out is exactly the gap this closes.
 */
export async function getReviewerStats(): Promise<ReviewerStats> {
	const [{ programTimezone }, reviews] = await Promise.all([
		getProgramSettings(),
		db.orm.public.SubmissionReview.where({ invalidated: false, pass: ReviewPass.FINAL })
			.where(review =>
				review.submission.some(submission => submission.themeProject.some(project => project.deletedAt.isNull())),
			)
			// Newest first, so the first row seen for a project is that project's most recent live review.
			.orderBy([review => review.createdAt.desc(), review => review.id.desc()])
			.select("createdAt", "id", "result")
			.include("submission", submission => submission.select("themeProjectId"))
			.all(),
	])

	const since = startOfDay(new Date(), programTimezone)
	const latest = new Map<string, { result: ReviewResult; today: boolean }>()
	for (const review of reviews) {
		if (!review.submission) throw new Error(`review ${review.id} has no submission`)
		const { themeProjectId } = review.submission
		if (latest.has(themeProjectId)) continue
		latest.set(themeProjectId, {
			result: review.result,
			today: parseDbTimestamp(review.createdAt) >= since,
		})
	}

	const projects = [...latest.values()]
	return {
		byResult: Object.values(ReviewResult).map(result => ({
			result,
			today: projects.filter(p => p.result === result && p.today).length,
			total: projects.filter(p => p.result === result).length,
		})),
		// A project reviewed today can only have been reviewed today by its latest review, so this is the same set the breakdown counts.
		reviewedToday: projects.filter(p => p.today).length,
		reviewedTotal: projects.length,
	}
}

export interface ProjectReviewStatusStat {
	label: string
	value: number
}

/**
 * The review board as one state per project: the same single state its card shows, counted once.
 *
 * A project has two phases and can be resubmitted, so a per-ship count puts one project in several slices at once – an approved design beside a build still in review, or a changes ship beside the resubmission that replaced it. This ring asks how many projects are in each state now, so every project contributes exactly one slice and the total is the number of projects that have been submitted. A project that has never left draft is in none of them.
 *
 * The state is `projectReviewState`, the same function the projects grid uses to colour a card, so the ring and the cards cannot disagree about which state a project is in. Deleted projects are left out, as they are on the grid.
 */
export async function getProjectReviewStatuses(): Promise<ProjectReviewStatusStat[]> {
	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null })
		.select("buildStatus", "designStatus")
		.all()

	const counts = { approved: 0, changes: 0, not_started: 0, pending: 0, rejected: 0 }
	for (const project of projects) counts[projectReviewState(project.designStatus, project.buildStatus)] += 1

	return [
		{ label: "Approved", value: counts.approved },
		{ label: "Needs changes", value: counts.changes },
		{ label: "Rejected", value: counts.rejected },
		{ label: "Pending", value: counts.pending },
	]
}
