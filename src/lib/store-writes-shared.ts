"use client"

import type { useRouter } from "next/navigation"
import { type Dispatch, type SetStateAction, useCallback } from "react"
import { DESIGN_WEEKS } from "./config/program"
import type { ParticipantGoal } from "./enums"
import type { StoreSnapshot } from "./queries/store"
import type { PostReelResult } from "./store"
import { type CheckpointState, EMPTY } from "./trail"
import type { SessionLog } from "./types"

/** The extra statements a hand-in can carry. */
export interface SubmitExtras {
	attachmentKeys?: string[]
	changesSinceLast?: string
	extraNotes?: string
	fundingDeclined?: boolean
	noMicrocontroller?: boolean
	notes?: string
	partialFundingAccepted?: boolean
}

/** A phase to take back out of review: a checkpoint id, or a project and phase for a warm-up with no checkpoint. */
export type UnsubmitTarget = string | { projectId: string; phase: "DESIGN" | "BUILD" }
/**
 * Post JSON and reload the snapshot.
 *
 * Errors are swallowed on purpose. Every caller has already patched local state optimistically, and the `router.refresh()` in the `finally` reloads the server's version either way – so a failed write corrects itself on screen instead of leaving the trail showing something that did not happen.
 */
export async function send(
	path: string,
	body: unknown,
	method: "DELETE" | "PATCH" | "POST" = "POST",
): Promise<boolean> {
	try {
		const res = await fetch(path, {
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		})
		return res.ok
	} catch {
		return false
	}
}

/** The provider's mutation hook for checkpoints and journal entries, kept apart from its ceremony and derivation. */
export interface StoreWrites {
	complete(id: string, patch?: Partial<CheckpointState>): void
	editSession(
		id: string,
		minutes: number,
		body: string,
		evidence?: Pick<SessionLog, "clips">,
		workedOn?: string,
	): Promise<string | null>
	finishOnboarding(): void
	logSession(
		id: string,
		minutes: number,
		body: string,
		evidence?: Pick<SessionLog, "clips">,
		workedOn?: string,
	): Promise<string | null>
	postReel(id: string, caption: string, objectKey: string): Promise<PostReelResult>
	setParticipantGoal(goal: ParticipantGoal, printerGoalId?: string): Promise<string | null>
	submitPhase(id: string, extra?: SubmitExtras): Promise<string | null>
	unsubmitPhase(target: UnsubmitTarget): Promise<string | null>
}

/** The project and phase a checkpoint id resolves to. */
interface CheckpointRoute {
	phase: "DESIGN" | "BUILD"
	projectId: string
}

/** What the write hooks share: the snapshot they read, the routing and patching built on it, and the router and setter they refresh and patch with. */
export interface WriteContext {
	facts: StoreSnapshot
	patchCheckpoint(id: string, patch: Partial<CheckpointState>): void
	routeOf(checkpointId: string): CheckpointRoute | null
	router: ReturnType<typeof useRouter>
	setFacts: Dispatch<SetStateAction<StoreSnapshot>>
}

/** The project and phase a checkpoint id belongs to. */
export function useCheckpointRoute(facts: StoreSnapshot): (checkpointId: string) => CheckpointRoute | null {
	return useCallback(
		(checkpointId: string): { projectId: string; phase: "DESIGN" | "BUILD" } | null => {
			// A warm-up's checkpoints carry their project: several share no week.
			const warmup = /^wu-([A-Za-z0-9_]+)-(?:entry-\d+|submit|reel-submission)$/.exec(checkpointId)
			if (warmup?.[1]) {
				const info = facts.warmups[warmup[1]]
				return info ? { phase: info.phase === "build" ? "BUILD" : "DESIGN", projectId: warmup[1] } : null
			}
			const weekId = Number(/^w(\d+)-/.exec(checkpointId)?.[1])
			if (!Number.isInteger(weekId) || weekId < 0) return null
			const designWeek = weekId > DESIGN_WEEKS ? weekId - DESIGN_WEEKS : weekId
			const projectId = facts.projectIdByWeek[designWeek]
			if (!projectId) return null
			return { phase: weekId > DESIGN_WEEKS ? "BUILD" : "DESIGN", projectId }
		},
		[facts.projectIdByWeek, facts.warmups],
	)
}

/** Patch a checkpoint in local state, dating it the first time it is done. */
export function usePatchCheckpoint(
	setFacts: Dispatch<SetStateAction<StoreSnapshot>>,
): (id: string, patch: Partial<CheckpointState>) => void {
	return useCallback(
		(id: string, patch: Partial<CheckpointState>) =>
			setFacts(f => {
				const prev = { ...EMPTY, ...f.progress[id] }
				return {
					...f,
					progress: {
						...f.progress,
						// The first completion is the one that dates it. Redoing a checkpoint should not move it up the project timeline past work that came after it.
						[id]: { ...prev, ...patch, at: prev.at ?? Date.now(), done: true },
					},
				}
			}),
		[setFacts],
	)
}
