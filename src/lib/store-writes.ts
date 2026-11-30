"use client"

import type { useRouter } from "next/navigation"
import { type Dispatch, type SetStateAction, useCallback } from "react"
import { errorMessage } from "./api-error"
import type { ParticipantGoal } from "./enums"
import type { StoreSnapshot } from "./queries/store"
import { useCheckpointWrites } from "./store-checkpoint-writes"
import { useSessionWrites } from "./store-session-writes"
import { useSubmitWrites } from "./store-submit-writes"
import { type StoreWrites, useCheckpointRoute, usePatchCheckpoint, type WriteContext } from "./store-writes-shared"

export { type SubmitExtras, send, type UnsubmitTarget } from "./store-writes-shared"

interface StoreWritesOptions {
	facts: StoreSnapshot
	router: ReturnType<typeof useRouter>
	setFacts: Dispatch<SetStateAction<StoreSnapshot>>
}

/**
 * Every write a checkpoint or journal entry can make, from one place.
 *
 * Each mutation posts to the API and then asks Next to re-render the layout, which reloads the snapshot. Several also patch local state first, because a round trip to Postgres between clicking a node and seeing it fill is long enough to feel broken – and if the request fails the refresh puts the truth back.
 */
export function useStoreWrites({ facts, router, setFacts }: StoreWritesOptions): StoreWrites {
	const routeOf = useCheckpointRoute(facts)
	const patchCheckpoint = usePatchCheckpoint(setFacts)
	const ctx: WriteContext = { facts, patchCheckpoint, routeOf, router, setFacts }
	const { complete, postReel } = useCheckpointWrites(ctx)
	const { submitPhase, unsubmitPhase } = useSubmitWrites(ctx)
	const { editSession, logSession } = useSessionWrites(ctx)

	/**
	 * The first checkpoint answered its last question.
	 *
	 * Patched here rather than left to the refresh that follows, because the gate that holds the goal prompt open is `onboardingDone && participantGoal === null`. Waiting for the round-trip would put the tab tour's spotlight on screen for the length of the request and then cover it with the prompt. The API has already confirmed this, so it is a fact and not a guess.
	 */
	const finishOnboarding = useCallback(() => {
		setFacts(f => ({ ...f, onboardingDone: true }))
	}, [setFacts])

	/**
	 * Record what this participant is here for.
	 *
	 * Unlike everything else in here, this one reports its failures instead of swallowing them, and it does NOT patch optimistically. The prompt that calls it is uncloseable: if the facts flipped before the write landed, a refused save would close the modal on the spot and unmount the error with it, leaving somebody stuck behind a prompt that looks finished and says nothing about why. So the gate opens only once the server agrees.
	 *
	 * Resolves to null once saved, or to the server's reason for refusing.
	 */
	const setParticipantGoal = useCallback(
		async (goal: ParticipantGoal, printerGoalId?: string): Promise<string | null> => {
			let refusal: string | null = null
			try {
				const res = await fetch("/api/goal", {
					body: JSON.stringify(printerGoalId ? { goal, printerGoalId } : { goal }),
					headers: { "content-type": "application/json" },
					method: "PATCH",
				})
				if (res.ok) setFacts(f => ({ ...f, goalId: printerGoalId ?? f.goalId, participantGoal: goal }))
				else {
					const err: unknown = await res.json().catch(() => null)
					refusal = errorMessage(err, "That did not save. Try again.")
				}
			} catch {
				refusal = "Could not reach the server. Try again."
			}

			// Either way the server has the last word, so a write that landed elsewhere while this one was refused cannot sit on top of it.
			router.refresh()
			return refusal
		},
		[router, setFacts],
	)

	return {
		complete,
		editSession,
		finishOnboarding,
		logSession,
		postReel,
		setParticipantGoal,
		submitPhase,
		unsubmitPhase,
	}
}
