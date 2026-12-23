import { z } from "zod"
import { readStored, writeStored } from "./browser-storage"

/** The server's ceiling for each free-text box on a submission. */
export const SUBMIT_DRAFT_FIELD_MAX = 4000

export const SubmitDraftSchema = z.object({
	changesSinceLast: z.string(),
	extraNotes: z.string(),
	failureHowToFix: z.string(),
	failureWhatBroke: z.string(),
	submissionsUsed: z.number().int().nonnegative(),
	works: z.enum(["yes", "no"]).nullable(),
})

export type SubmitDraft = z.infer<typeof SubmitDraftSchema>

export interface SubmitDraftFields {
	changesSinceLast: string
	extraNotes: string
	failureHowToFix: string
	failureWhatBroke: string
	works: "yes" | "no" | null
}

/** Keyed by draft id: the maker, the project and the checkpoint together (see `draftIdFor`). */
export const submitDraftKey = (draftId: string) => `halflife.submit-autosave.${draftId}`

export const clampSubmitDraftField = (value: string) => value.slice(0, SUBMIT_DRAFT_FIELD_MAX)

export const submitDraftHasContent = (fields: SubmitDraftFields): boolean =>
	fields.works !== null
	|| fields.changesSinceLast.trim() !== ""
	|| fields.extraNotes.trim() !== ""
	|| fields.failureHowToFix.trim() !== ""
	|| fields.failureWhatBroke.trim() !== ""

export function parseSubmitDraft(raw: string | null): SubmitDraft | null {
	if (!raw) return null
	try {
		const parsed: unknown = JSON.parse(raw)
		const result = SubmitDraftSchema.safeParse(parsed)
		if (!result.success) return null
		return {
			changesSinceLast: clampSubmitDraftField(result.data.changesSinceLast),
			extraNotes: clampSubmitDraftField(result.data.extraNotes),
			failureHowToFix: clampSubmitDraftField(result.data.failureHowToFix),
			failureWhatBroke: clampSubmitDraftField(result.data.failureWhatBroke),
			submissionsUsed: result.data.submissionsUsed,
			works: result.data.works,
		}
	} catch {
		return null
	}
}

/**
 * A draft for this submission attempt. A stale draft from an earlier attempt (the count has moved on since another tab submitted) is ignored rather than resurrected onto a later review round.
 */
export function readSubmitDraft(draftId: string, submissionsUsed: number): SubmitDraft | null {
	const draft = parseSubmitDraft(readStored(submitDraftKey(draftId)))
	if (!draft || draft.submissionsUsed !== submissionsUsed) return null
	return draft
}

export function writeSubmitDraft(draftId: string, draft: SubmitDraft): void {
	writeStored(
		submitDraftKey(draftId),
		JSON.stringify({
			...draft,
			changesSinceLast: clampSubmitDraftField(draft.changesSinceLast),
			extraNotes: clampSubmitDraftField(draft.extraNotes),
			failureHowToFix: clampSubmitDraftField(draft.failureHowToFix),
			failureWhatBroke: clampSubmitDraftField(draft.failureWhatBroke),
		}),
	)
}

export function clearSubmitDraft(draftId: string): void {
	writeStored(submitDraftKey(draftId), null)
}
