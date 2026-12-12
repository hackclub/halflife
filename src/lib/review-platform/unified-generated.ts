import "server-only"
import { getAirtableConfig } from "@/lib/airtable/client"
import { deflationFor, numberCell } from "@/lib/airtable/deflation"
import { fieldKey, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { yswsFieldsFor } from "@/lib/airtable/submission-fields"
import { lastRecordId } from "@/lib/airtable/sync"
import { UNIFIED_EDITABLE, type UnifiedFieldValues } from "@/lib/airtable/unified-overrides"
import { displayName } from "@/lib/display-name"
import { Phase } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { round2 } from "@/lib/money"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import {
	buildWriteupParagraph,
	composeJustification,
	signedJustification,
	upgradeBuildJustification,
} from "@/lib/review-platform/justification"
import { getReviewDetail } from "@/lib/review-platform/queries"
import type { ReviewViewer } from "@/lib/review-platform/types"
import { parseDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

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

export interface Generated {
	claimedHours: number | null
	fields: UnifiedFieldValues
	screenshots: string[]
}

/**
 * The approval's justification, composed from the decision when the review holds none.
 *
 * Approvals from 2026-11-25 until the decision route saved it again were stored without one, though the reviewer's technical features and any whole-project deflation note were kept. The reviewer's free-text hours justification of a per-entry deflation was not, so it is missing from what this composes.
 */
export async function approvalJustification(review: {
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
		technicalFeatures: detail.ship.kind === "design" ? (review.technicalFeatures ?? "") : "",
	})
	return signedJustification(text, reviewer)
}

/**
 * What Half Life would put in each T2 column on its own: the row as hand-in writes it, with the hours and justification the decision wrote.
 *
 * The hours are the decision's figure – the approved total when the review cut the claim, else the claim – which is what `Optional - Override Hours Spent` holds after the decision (see `deflationColumns` in lib/airtable/review-decision). The justification is the approval's own account (see lib/review-platform/justification).
 */
export async function generatedValues(review: {
	frozenApprovedHours: number | null
	justification: string | null
	phase: Phase
	themeProjectId: string
}): Promise<Generated> {
	const [cells, project, handIn] = await Promise.all([
		yswsFieldsFor(review.themeProjectId, review.phase, { preview: true }),
		db.orm.public.ThemeProject.whereUnique({ id: review.themeProjectId })
			.select("approvedHours", "designApprovedHours")
			.first(),
		// The latest hand-in, as the row's Playable URL reads it: a build without a video carries its write-up in the justification instead.
		review.phase === Phase.BUILD
			? db.orm.public.PhaseSubmission.where({ phase: review.phase, themeProjectId: review.themeProjectId })
					.orderBy(submission => submission.createdAt.desc())
					.select("demoVideoKey", "failureHowToFix", "failureWhatBroke", "notes")
					.first()
			: null,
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
		// A build approved before builds had their own rules page carries the design's link and no word on the design's hours.
		overrideHoursSpentJustification:
			review.justification && review.phase === Phase.BUILD
				? upgradeBuildJustification(
						review.justification,
						project.designApprovedHours ?? null,
						handIn ? buildWriteupParagraph(handIn) : null,
					)
				: (review.justification ?? ""),
	}
	const shots: unknown = cells[fieldKey(YSWS_SUBMISSION.fields.screenshot)]
	const screenshots = Array.isArray(shots)
		? shots.flatMap((shot: unknown) => (isRecord(shot) && typeof shot.url === "string" ? [shot.url] : []))
		: []
	return { claimedHours: claimed, fields: values, screenshots }
}

/** Why the row can't be written from here, or null when it can. */
export async function airtableProblem(themeProjectId: string, phase: Phase): Promise<string | null> {
	const settings = await getProgramSettings()
	if (!settings.airtableSyncEnabled) return "Airtable sync is off in the program settings, so nothing can be sent."
	if (!getAirtableConfig()) return "Airtable isn't configured on this deployment, so nothing can be sent."
	if (!(await lastRecordId(themeProjectId, phase)))
		return "This hand-in has no Airtable row. Retry its sync from the project's admin page first."
	return null
}
