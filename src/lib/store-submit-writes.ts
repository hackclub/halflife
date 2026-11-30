"use client"

import { useCallback } from "react"
import { errorMessage } from "./api-error"
import type { StoreWrites, SubmitExtras, UnsubmitTarget, WriteContext } from "./store-writes-shared"
import { EMPTY } from "./trail"

/** Handing a phase in for review, and taking it back out. */
export function useSubmitWrites({
	patchCheckpoint,
	routeOf,
	router,
	setFacts,
}: WriteContext): Pick<StoreWrites, "submitPhase" | "unsubmitPhase"> {
	// Server first, like logSession: the submit route runs the repo checks and can refuse, and a week shown as handed in that then quietly reopens on the next refresh is worse than a sheet that says what is wrong.
	const submitPhase = useCallback(
		async (id: string, extra: SubmitExtras = {}): Promise<string | null> => {
			const route = routeOf(id)
			if (!route) return "This week has no project to submit."
			let res: Response
			try {
				res = await fetch(`/api/projects/${route.projectId}/submit`, {
					body: JSON.stringify({
						phase: route.phase,
						...(extra.notes ? { notes: extra.notes } : {}),
						...(extra.extraNotes ? { extraNotes: extra.extraNotes } : {}),
						...(extra.changesSinceLast ? { changesSinceLast: extra.changesSinceLast } : {}),
						attachmentKeys: extra.attachmentKeys ?? [],
						// Only ever sent as true, so a stale tick from a cart that has since shrunk cannot ride along on the next one. Same for a declined grant: the server records what this hand-in said, not what a previous one did.
						...(extra.partialFundingAccepted ? { partialFundingAccepted: true } : {}),
						...(extra.fundingDeclined ? { fundingDeclined: true } : {}),
						...(extra.noMicrocontroller ? { noMicrocontroller: true } : {}),
					}),
					headers: { "content-type": "application/json" },
					method: "POST",
				})
			} catch {
				return "Could not reach the server. Nothing was submitted. Try again."
			}
			if (!res.ok) {
				const err: unknown = await res.json().catch(() => null)
				return errorMessage(err, "The week was not submitted. Try again.")
			}
			patchCheckpoint(id, {})
			router.refresh()
			return null
		},
		[patchCheckpoint, routeOf, router],
	)

	/**
	 * Take a handed-in week back out of review, so it can be changed and handed in again. Only a week still waiting for a reviewer can be – the server refuses once a decision is made, or while a reviewer has it open.
	 *
	 * A checkpoint id resolves to its project through `projectIdByWeek`, which works for the trail. A warm-up project has no checkpoint: several of them share week 0, so a week id cannot say which one, and the caller names the project and phase instead.
	 */
	const unsubmitPhase = useCallback(
		async (target: UnsubmitTarget): Promise<string | null> => {
			const fromCheckpoint = typeof target === "string"
			const route = fromCheckpoint ? routeOf(target) : { phase: target.phase, projectId: target.projectId }
			if (!route) return "This week has no project to unsubmit."
			let res: Response
			try {
				res = await fetch(`/api/projects/${route.projectId}/unsubmit`, {
					body: JSON.stringify({ phase: route.phase }),
					headers: { "content-type": "application/json" },
					method: "POST",
				})
			} catch {
				return "Could not reach the server. Nothing changed. Try again."
			}
			if (!res.ok) {
				const err: unknown = await res.json().catch(() => null)
				return errorMessage(err, "The week was not unsubmitted. Try again.")
			}
			if (fromCheckpoint) {
				const weekId = Number(/^w(\d+)-/.exec(target)?.[1])
				if (Number.isInteger(weekId))
					setFacts(f => ({
						...f,
						phaseStatusByWeek: { ...f.phaseStatusByWeek, [weekId]: "draft" },
						progress: { ...f.progress, [target]: { ...EMPTY, ...f.progress[target], done: false } },
					}))
			}
			router.refresh()
			return null
		},
		[routeOf, router, setFacts],
	)

	return { submitPhase, unsubmitPhase }
}
