import "server-only"
import { after } from "next/server"
import { markHeldApproval, mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { reviewStatusForResult } from "@/lib/airtable/sync-labels"
import { parseUnifiedOverrides } from "@/lib/airtable/unified-overrides"
import { ReviewResult } from "@/lib/enums"
import { hasPermission, Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import {
	adjustDecidedHours,
	approvalSigner,
	type HackatimeAdjustment,
	type HoursAdjustment,
	type ProjectAdjustment,
} from "@/lib/review-hours"
import {
	composeJustification,
	signedJustification,
	technicalFeaturesIn,
	withTechnicalFeatures,
} from "@/lib/review-platform/justification"
import { getReviewDetail } from "@/lib/review-platform/queries"
import { reviewViewerFor } from "@/lib/review-platform/viewer"
import type { RpcGate } from "@/lib/rpc/server"
import { parseDbTimestamp } from "@/lib/time"

/**
 * Re-deflating a decision's journal entries, or its whole-project time, without changing the decision. An approval is re-paid at the new total, its justification is composed again from the new numbers, and the row follows; a return or rejection only keeps the times for the next review. The maker is not messaged.
 *
 * `justification` puts back an account written earlier instead of composing one, for a deflation that is being restored.
 */
export async function readjustHours(
	gate: RpcGate,
	submissionId: string,
	change: {
		canExceedClaim: boolean
		entries: readonly HoursAdjustment[]
		hackatime?: readonly HackatimeAdjustment[]
		justification?: string
		project?: ProjectAdjustment | null
	},
): Promise<{ approvedHours: number | null; unrecovered: number }> {
	const { canExceedClaim, entries, hackatime, project } = change
	const outcome = await adjustDecidedHours(submissionId, gate.user, entries, {
		asT2: hasPermission(gate.roles, Permission.REVIEW_UNIFIED),
		canExceedClaim,
		hackatime,
		project,
	})
	// Only an approval has hours on its row and an account quoting them.
	if (outcome.approvedHours === null) return { approvedHours: null, unrecovered: 0 }

	// The approval's account quotes the hours and each entry's deflation note, so it is written again from them. Only a website approval has one; the reviewer's hand edits to it are replaced, and T2 is where to change the text from here.
	const review = await db.orm.public.SubmissionReview.where({ invalidated: false, submissionId })
		.orderBy(row => row.createdAt.desc())
		.first()
	let { justification } = change
	const signer = await approvalSigner(review, gate.user, reviewViewerFor(gate).displayName)
	if (review && justification !== undefined)
		await db.orm.public.SubmissionReview.where({ id: review.id }).updateFirst({ justification })
	else if (review?.justification) {
		const viewer = reviewViewerFor(gate)
		const detail = await getReviewDetail(submissionId, viewer)
		if (detail) {
			const text = composeJustification({
				approvedAt: parseDbTimestamp(review.createdAt),
				approvedHours: outcome.approvedHours,
				claimedHours: detail.breakdown.journalHoursClaimed + detail.breakdown.hackatimeClaimedHours,
				context: detail.justification,
				entries: detail.entries,
				hackatimeHours: detail.breakdown.hackatimeHours,
				hackatimeLinks: detail.breakdown.hackatimeLinks,
				// A whole-project deflation is accounted for by its own note, which the review keeps as `deflationReason`.
				...(review.projectHours === null ? {} : { hoursJustification: review.deflationReason ?? "", project: true }),
				reviewer: signer.name,
				technicalFeatures: review.technicalFeatures ?? "",
			})
			justification = signedJustification(text, signer.name)
			await db.orm.public.SubmissionReview.where({ id: review.id }).updateFirst({ justification })
		}
	}

	// One an admin saved at T2 stands over the row and would go on quoting the old hours, so it is written again too, keeping only the technical features they chose.
	const overrides = parseUnifiedOverrides(review?.unifiedOverrides)
	const saved = overrides.fields.overrideHoursSpentJustification
	if (review && justification !== undefined && saved !== undefined)
		await db.orm.public.SubmissionReview.where({ id: review.id }).updateFirst({
			unifiedOverrides: {
				fields: {
					...overrides.fields,
					overrideHoursSpentJustification: withTechnicalFeatures(justification, technicalFeaturesIn(saved)),
				},
				...(overrides.screenshots ? { screenshots: [...overrides.screenshots] } : {}),
			},
		})

	// A held approval's row shows its T1 columns (see `markHeldApproval`), so it takes the new hours and account and keeps `T1 Approved`.
	if (outcome.held)
		after(() =>
			markHeldApproval(outcome.themeProjectId, outcome.phase, {
				approvedHours: outcome.approvedHours,
				deflationReason: review?.deflationReason ?? null,
				justification: justification ?? review?.justification ?? null,
				reason: review?.reason ?? null,
				reviewerEmail: review?.reviewerEmail ?? null,
			}),
		)
	// Same status, note and reviewer as the approval, so the row only picks up the new hours and account.
	else
		after(() =>
			mirrorReviewDecision(
				outcome.themeProjectId,
				outcome.phase,
				reviewStatusForResult(ReviewResult.APPROVED),
				review?.feedback || null,
				signer.email,
				null,
				review?.reason ?? null,
				justification,
			),
		)

	return { approvedHours: outcome.approvedHours, unrecovered: outcome.unrecovered }
}
