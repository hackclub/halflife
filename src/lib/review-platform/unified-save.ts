import "server-only"
import { after } from "next/server"
import { getAirtableConfig } from "@/lib/airtable/client"
import { columnExists } from "@/lib/airtable/field-probe"
import { recordMirrorFailure, syncReviewDecisionToYsws } from "@/lib/airtable/review-decision"
import { fieldKey, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { lastRecordId } from "@/lib/airtable/sync"
import {
	hoursCell,
	isUnifiedFieldKey,
	MAX_SCREENSHOTS,
	playableUrlMissing,
	UNIFIED_EDITABLE,
	type UnifiedOverrides,
	unifiedCell,
} from "@/lib/airtable/unified-overrides"
import { updateYswsRecord } from "@/lib/airtable/ysws"
import { supersedeOpenDisputesOnApproval } from "@/lib/disputes"
import { type Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { isHackatimeBanned } from "@/lib/hackatime"
import { notifyApprovalSentOn } from "@/lib/notifications"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import { signedGithubAttachments } from "@/lib/repo-checks"
import { applyHeldApproval } from "@/lib/review-apply"
import { airtableProblem, approvalJustification, generatedValues } from "@/lib/review-platform/unified-generated"
import { publishReviewDecision } from "@/lib/review-publish"
import { formatDbTimestamp } from "@/lib/time"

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

const TAKEN_BACK = "This approval was taken back while it was being sent, so it was not sent to Unified"
/** Recorded as a failed decision write, which has the hourly replay set the row's status to where the phase now stands. */
const recordTakenBack = (themeProjectId: string, phase: Phase, detail: string): Promise<void> =>
	recordMirrorFailure(
		themeProjectId,
		phase,
		YSWS_REVIEW_STATUS.approved,
		`the approval was taken back while it was being sent${detail}`,
		false,
	)

const stillStands = async (reviewId: string): Promise<boolean> =>
	(await db.orm.public.SubmissionReview.where({ id: reviewId, invalidated: false }).select("id").first()) !== null

const alreadySent = async (reviewId: string): Promise<boolean> =>
	(await db.orm.public.SubmissionReview.where({ id: reviewId })
		.where(row => row.unifiedApprovedAt.isNotNull())
		.select("id")
		.first()) !== null

/**
 * Take the tick back off a row whose approval was withdrawn while it was being written.
 *
 * Airtable's automation runs on the tick, so it may already have copied the row, which only a person can check.
 */
async function undoSend(recordId: string, themeProjectId: string, phase: Phase): Promise<never> {
	const undone = await updateYswsRecord(recordId, { [fieldKey(YSWS_SUBMISSION.fields.submitToUnified)]: false })
	await recordTakenBack(
		themeProjectId,
		phase,
		undone.ok
			? ". The Submit to Unified tick was removed; check the row did not reach Unified"
			: `, and the Submit to Unified tick could not be removed (${undone.reason}). Untick it and check the row did not reach Unified`,
	)
	throw new HttpError(
		"CONFLICT",
		undone.ok
			? "This approval was taken back while it was being sent. The row was unticked, but check it did not reach Unified"
			: "This approval was taken back while it was being sent, and the row could not be unticked. Untick it in Airtable and check it did not reach Unified",
	)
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
				.include("themeProject", owned =>
					owned
						.select("buildStatus", "deletedAt", "designStatus", "githubRepo", "userId")
						.include("user", user => user.select("hackatimeUserId", "slackId")),
				),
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

	// Asked live and before applying, so a banned maker is never paid. No answer refuses too: a retry is cheap and a payout is not.
	if (input.approve && project.user) {
		const banned = await isHackatimeBanned(project.user)
		if (banned) throw new HttpError("FORBIDDEN", "This maker is banned on Hackatime, so this can't be sent to Unified")
		if (banned === null)
			throw new HttpError(
				"UNAVAILABLE",
				"Couldn't check whether this maker is banned on Hackatime. Try again in a minute",
			)
	}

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
		if (!(await stillStands(review.id))) throw new HttpError("CONFLICT", TAKEN_BACK)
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
	// A README's pasted GitHub image 404s to Airtable, which fetches the attachment itself; it gets the URL GitHub signs, minted now so it is still good when Airtable reads it.
	const signed: { [url: string]: string } = await signedGithubAttachments(project.githubRepo, screenshots).catch(
		() => ({}),
	)
	cells[fieldKey(YSWS_SUBMISSION.fields.screenshot)] = screenshots.map(url => ({ url: signed[url] ?? url }))
	if (input.approve) {
		cells[fieldKey(YSWS_SUBMISSION.fields.submitToUnified)] = true
		// The admin sending it on is its T2 Reviewer. Left out on a base without the column, which would refuse the whole write.
		const config = getAirtableConfig()
		if (config && (await columnExists(config, YSWS_SUBMISSION.tableId, YSWS_SUBMISSION.fields.t2Reviewer.name))) {
			const admin = await db.orm.public.User.whereUnique({ id: adminId }).select("email").first()
			cells[fieldKey(YSWS_SUBMISSION.fields.t2Reviewer)] = admin?.email ?? ""
		}
	}
	// Asked again right before the tick, which starts a copy into the unified database that nothing here can undo.
	if (input.approve && !(await stillStands(review.id))) {
		await recordTakenBack(submission.themeProjectId, submission.phase, ". It was not sent to Unified")
		throw new HttpError("CONFLICT", TAKEN_BACK)
	}
	// Another admin's send may have landed since this one loaded. Its row is already being copied, so these values must not replace the ones it checked. A save that applied the approval goes on, because it still has the decision to publish.
	if (input.approve && !applied && (await alreadySent(review.id)))
		throw new HttpError("ALREADY_RESOLVED", "This approval was already sent to Unified")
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

	if (!input.approve) return { sent: false }
	// This phase is approved now (applied above, or already standing on a legacy approval), so a dispute still open on it questions a decision that no longer stands: T2 closes it as superseded by the system, after the row write that publishes the approval and before the stamp below, so a refusal earlier in this save leaves the dispute for the retry that completes the send.
	await supersedeOpenDisputesOnApproval(submission.themeProjectId, submission.phase)

	const stamped = await db.orm.public.SubmissionReview.where({ id: review.id, invalidated: false })
		.where(row => row.unifiedApprovedAt.isNull())
		.updateAndCount({ unifiedApprovedAt: formatDbTimestamp(new Date()), unifiedApprovedById: adminId })
	// Nothing stamped means another admin's send got there first, or the approval was taken back during the write.
	if (stamped === 0 && !(await stillStands(review.id)))
		await undoSend(recordId, submission.themeProjectId, submission.phase)

	// The approval was applied by this save, so it is published now – after the row write and the stamp above, so a refusal
	// there leaves the approval unstamped and unpublished for a retry (which finds it already applied, writes
	// the row, stamps it and sends the maker's notice through `notifyApprovalSentOn` below). Publishing first
	// would tell the row's followers about a send that had not reached Airtable. It and the maker's
	// notice run after the response, as T1's decisions do: the admin need not wait.
	if (applied)
		after(() =>
			publishReviewDecision(
				applied,
				{
					deflationReason: review.deflationReason,
					feedback: review.feedback,
					justification,
					reason: review.reason,
					reviewerEmail: review.reviewerEmail,
				},
				{ skipMirror: true },
			),
		)

	if (stamped > 0) after(() => notifyApprovalSentOn([review.id]))
	return { sent: true }
}
