"use client"

import type { Dispatch, ReactNode, SetStateAction } from "react"
import { useConfirm } from "./useConfirm"

export interface FundingDecline {
	/** The box that asks before declining funding. Rendered by the sheet, so it sits inside the modal. */
	confirmDialog: ReactNode
	toggleDeclinedFunding(): void
}

/**
 * The decline-funding box. Declining is the one choice in this sheet that an edit cannot quietly undo – once handed in without it there is no grant to order – so the box asks once more, following the repo's window.confirm precedent for irreversible choices.
 */
export function useFundingDecline(
	bomEmpty: boolean,
	declinedFunding: boolean,
	setAcceptsPartialFunding: Dispatch<SetStateAction<boolean>>,
	setDeclinedFunding: Dispatch<SetStateAction<boolean>>,
): FundingDecline {
	const { confirm, dialog: confirmDialog } = useConfirm()

	async function askDeclinedFunding(): Promise<void> {
		if (declinedFunding) {
			setDeclinedFunding(false)
			return
		}
		const answer = await confirm({
			confirmLabel: "Submit without funding",
			message: bomEmpty
				? "No parts funding will be ordered for this project. You can still change your mind before you submit."
				: "Your parts list stays on the project for the reviewer to see, but approving it orders no grant. You can still change your mind before you submit.",
			title: bomEmpty ? "Submit with an empty parts list?" : "Submit without any parts funding?",
			tone: "danger",
		})
		if (answer === null) return
		setDeclinedFunding(true)
		setAcceptsPartialFunding(false)
	}

	function toggleDeclinedFunding(): void {
		void askDeclinedFunding()
	}

	return { confirmDialog, toggleDeclinedFunding }
}
