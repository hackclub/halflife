"use client"

import { useState } from "react"
import { draftedOverride } from "@/components/review/decision-hours"
import { secondsToHours } from "@/components/review/format"
import { useDraft } from "@/components/review/hooks"
import { useHoursJustification, useProjectDeflation } from "@/components/review/ProjectDeflation"
import { projectNoteText } from "@/components/review/ReviewNotes"
import { composeJustification, editBeforeTail, mergeEdits } from "@/lib/review-platform/justification"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"

export interface DecisionDraft {
	/** The total the approval will freeze. */
	approvedHours: number
	awardUsd: number | null
	/** Forget everything typed, once the decision it was for is recorded. */
	clearDraft(): void
	/** Whether any journal entry was cut, or the whole project's time. Without one, the hours justification is required to approve. */
	deflated: boolean
	editJustification(field: HTMLTextAreaElement): void
	feedback: string
	funded: boolean
	grant: string
	grantInvalid: boolean
	grantUsd: number | null
	/** Whether a linked Hackatime project was counted for less than it tracks. It has no note of its own, so the hours justification is required to say why. */
	hackatimeCut: boolean
	hoursInvalid: boolean
	hoursJustification: string
	hoursOverride: string
	hoursValue: number | null
	justificationAt(approvedAt: Date): string
	justificationBase: string
	picked: ReviewDetail["tiers"][number] | null
	/** The whole project deflated at once (see ProjectDeflation): its time is the hours override, and the hours justification is always required. */
	projectDeflation: ReturnType<typeof useProjectDeflation>
	reason: string
	revertJustification(): void
	setFeedback(value: string): void
	setGrant(value: string): void
	setHoursJustification(value: string): void
	setHoursOverride(value: string): void
	setTechnicalFeatures(value: string): void
	setTier(value: string): void
	shownAt: Date
	signOff: string
	technicalFeatures: string
	tier: string
	/** The first journal entry cut with no note saying why, which keeps Approve off. None under a whole-project deflation, which explains itself in the hours justification. */
	unjustified: ReviewDetail["entries"][number] | undefined
}

/** The decision panel's draft: the fields a reviewer types, kept across a reload, and the justification they edit. */
export function useDecisionDraft(detail: ReviewDetail, viewer: ReviewViewer): DecisionDraft {
	const { project, ship, tiers } = detail
	const design = ship.kind === "design"

	const draft = (field: string): string => `submission:${ship.id}:${field}`
	const [tier, setTier] = useState<string>(String(project.tier ?? project.requestedTier ?? ""))
	const [grant, setGrant, clearGrant] = useDraft(draft("grant"))
	const [hoursOverride, setHoursOverride, clearHoursOverride] = useDraft(draft("hours"))
	const [feedback, setFeedback, clearFeedback] = useDraft(draft("feedback"))
	const [technicalFeatures, setTechnicalFeatures, clearTechnicalFeatures] = useDraft(draft("features"))
	const [hoursJustification, setHoursJustification, clearHoursJustification] = useHoursJustification(detail)
	// The reviewer's edits of the generated justification, kept as the text they edited and the text it was generated from, so later deflation can be merged in under them (see `mergeEdits`).
	const [justificationBase, setJustificationBase, clearJustificationBase] = useDraft(draft("justification-base"))
	const [justificationText, setJustificationText, clearJustificationText] = useDraft(draft("justification"))
	// The setter is unused: it is kept so the state reads as a value and setter pair, which the naming rule requires.
	// biome-ignore lint/correctness/noUnusedVariables: the setter is kept for the naming rule
	const [shownAt, setShownAt] = useState(() => new Date()) // oxlint-disable-line eslint/no-unused-vars

	const picked = tiers.find(t => String(t.id) === tier) ?? null
	const grantUsd = grant.trim() === "" ? null : Number(grant)
	const grantInvalid = grantUsd !== null && (!Number.isInteger(grantUsd) || grantUsd < 0 || grantUsd > 500)
	const projectDeflation = useProjectDeflation(detail)
	const hoursValue = projectDeflation.on
		? projectDeflation.seconds === null
			? null
			: secondsToHours(projectDeflation.seconds)
		: draftedOverride(hoursOverride, detail.breakdown)
	const hoursInvalid = hoursValue !== null && (!Number.isFinite(hoursValue) || hoursValue < 0)
	const funded = design && !ship.fundingDeclined
	const awardUsd = grantUsd ?? picked?.grantUsd ?? null
	// The decision's internal note is the project's notes under "Flags & notes". A rejection asks for its own justification instead.
	const reason = projectNoteText(detail.notes)

	// What the approval will freeze (see `finalizeReview`), against the claim hand-in wrote to the row's `Hours spent (self reported)`.
	const approvedHours = (hoursInvalid ? null : hoursValue) ?? detail.breakdown.computedTotal
	const claimedHours =
		detail.breakdown.journalHoursClaimed + (detail.breakdown.hackatimeClaimedHours ?? detail.breakdown.hackatimeHours)
	const deflated = projectDeflation.on
		? approvedHours < claimedHours
		: detail.entries.some(
				entry => entry.countsHours && entry.approvedSeconds !== null && entry.approvedSeconds < entry.secondsSpent,
			)
	const hackatimeCut = // An offline pack saved before links were listed has none.
		(detail.breakdown.hackatimeLinks ?? []).some(
			link => link.approvedSeconds !== null && link.approvedSeconds < link.claimedSeconds,
		)
	const unjustified = projectDeflation.on
		? undefined
		: detail.entries.find(
				entry =>
					entry.countsHours
					&& entry.approvedSeconds !== null
					&& entry.approvedSeconds < entry.secondsSpent
					&& !entry.reviewerNote?.trim(),
			)
	const signOff = `\n\n${detail.justification.signOff}`
	const generatedAt = (approvedAt: Date): string =>
		composeJustification({
			approvedAt,
			approvedHours,
			claimedHours,
			context: detail.justification,
			entries: detail.entries,
			hackatimeHours: detail.breakdown.hackatimeHours,
			hackatimeLinks: detail.breakdown.hackatimeLinks,
			hoursJustification,
			project: projectDeflation.on,
			reviewer: viewer.displayName,
			// A build is judged on its demo, and its features were given at design, so its account carries none.
			technicalFeatures: detail.ship.kind === "design" ? technicalFeatures : "",
		})
	const justificationAt = (approvedAt: Date): string =>
		justificationBase
			? mergeEdits(justificationBase, justificationText, generatedAt(approvedAt))
			: generatedAt(approvedAt)

	function editJustification(field: HTMLTextAreaElement): void {
		const { body, caret } = editBeforeTail(
			`${justificationAt(shownAt)}${signOff}`,
			field.value,
			field.selectionStart,
			signOff,
		)
		setJustificationBase(generatedAt(shownAt))
		setJustificationText(body)
		if (body + signOff !== field.value) requestAnimationFrame(() => field.setSelectionRange(caret, caret))
	}

	function revertJustification(): void {
		clearJustificationBase()
		clearJustificationText()
	}

	function clearDraft(): void {
		clearFeedback()
		clearGrant()
		clearHoursJustification()
		clearHoursOverride()
		clearTechnicalFeatures()
		projectDeflation.clear()
		revertJustification()
	}

	return {
		approvedHours,
		awardUsd,
		clearDraft,
		deflated,
		editJustification,
		feedback,
		funded,
		grant,
		grantInvalid,
		grantUsd,
		hackatimeCut,
		hoursInvalid,
		hoursJustification,
		hoursOverride,
		hoursValue,
		justificationAt,
		justificationBase,
		picked,
		projectDeflation,
		reason,
		revertJustification,
		setFeedback,
		setGrant,
		setHoursJustification,
		setHoursOverride,
		setTechnicalFeatures,
		setTier,
		shownAt,
		signOff,
		technicalFeatures,
		tier,
		unjustified,
	}
}
