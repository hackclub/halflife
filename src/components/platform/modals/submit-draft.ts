"use client"

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react"
import {
	clampSubmitDraftField,
	clearSubmitDraft,
	readSubmitDraft,
	submitDraftHasContent,
	writeSubmitDraft,
} from "@/lib/submission-draft"

type Works = "yes" | "no" | null

export interface SubmitDraftState {
	changesSinceLast: string
	clearDraft(): void
	discardDraft(): void
	draftRestored: boolean
	extraNotes: string
	failureHowToFix: string
	failureWhatBroke: string
	hasDraft: boolean
	setChangesSinceLast: Dispatch<SetStateAction<string>>
	setExtraNotes: Dispatch<SetStateAction<string>>
	setFailureHowToFix: Dispatch<SetStateAction<string>>
	setFailureWhatBroke: Dispatch<SetStateAction<string>>
	setWorks: Dispatch<SetStateAction<Works>>
	works: Works
}

/**
 * The submit sheet's working copy: the choice of working or not, the failure write-up and the reviewer notes, kept in this browser as they are typed.
 *
 * Closing the sheet, reloading, or navigating away restores the same draft next time it opens, so a long write-up is not lost to a stray click. A successful submission clears it.
 */
export function useSubmitDraft(checkpointId: string, submissionsUsed: number): SubmitDraftState {
	// Peeked during render; the stored draft is only a seed for state after that.
	// oxlint-disable-next-line react/hook-use-state
	const [draft] = useState(() => readSubmitDraft(checkpointId, submissionsUsed))
	const draftRestored = draft !== null
	const [works, setWorks] = useState<Works>(draft?.works ?? null)
	const [failureWhatBroke, setFailureWhatBroke] = useState(() =>
		draft ? clampSubmitDraftField(draft.failureWhatBroke) : "",
	)
	const [failureHowToFix, setFailureHowToFix] = useState(() =>
		draft ? clampSubmitDraftField(draft.failureHowToFix) : "",
	)
	const [extraNotes, setExtraNotes] = useState(() => (draft ? clampSubmitDraftField(draft.extraNotes) : ""))
	const [changesSinceLast, setChangesSinceLast] = useState(() =>
		draft ? clampSubmitDraftField(draft.changesSinceLast) : "",
	)
	const clearedRef = useRef(false)

	const hasDraft = submitDraftHasContent({
		changesSinceLast,
		extraNotes,
		failureHowToFix,
		failureWhatBroke,
		works,
	})

	useEffect(() => {
		if (clearedRef.current) return
		if (!hasDraft) {
			clearSubmitDraft(checkpointId)
			return
		}
		writeSubmitDraft(checkpointId, {
			changesSinceLast,
			extraNotes,
			failureHowToFix,
			failureWhatBroke,
			submissionsUsed,
			works,
		})
	}, [checkpointId, submissionsUsed, changesSinceLast, extraNotes, failureHowToFix, failureWhatBroke, works, hasDraft])

	const clearDraft = useCallback(() => {
		clearedRef.current = true
		clearSubmitDraft(checkpointId)
	}, [checkpointId])

	const discardDraft = useCallback(() => {
		clearedRef.current = false
		setWorks(null)
		setFailureWhatBroke("")
		setFailureHowToFix("")
		setExtraNotes("")
		setChangesSinceLast("")
		clearSubmitDraft(checkpointId)
	}, [checkpointId])

	return {
		changesSinceLast,
		clearDraft,
		discardDraft,
		draftRestored,
		extraNotes,
		failureHowToFix,
		failureWhatBroke,
		hasDraft,
		setChangesSinceLast,
		setExtraNotes,
		setFailureHowToFix,
		setFailureWhatBroke,
		setWorks,
		works,
	}
}
