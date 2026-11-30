"use client"

import { useCallback } from "react"
import { errorMessage } from "./api-error"
import { round2 } from "./money"
import { DEFAULT_SESSION_TITLE } from "./schemas/session"
import type { StoreWrites, WriteContext } from "./store-writes-shared"
import { EMPTY } from "./trail"
import type { SessionLog } from "./types"

/** Journal entries: logging a new one, and correcting a finished one. */
export function useSessionWrites({
	facts,
	routeOf,
	router,
	setFacts,
}: WriteContext): Pick<StoreWrites, "editSession" | "logSession"> {
	/**
	 * One saved journal: the entry, the time claimed, and the evidence for it.
	 *
	 * Note what this does NOT do any more: credit coins. Hours are paid for when a reviewer approves the phase, not when they are claimed – otherwise the currency is self-issued, and a week could be spent in the shop before anyone had looked at it. The trail still moves immediately, because the node is the entry rather than the payment.
	 */
	const logSession = useCallback(
		async (
			id: string,
			minutes: number,
			body: string,
			evidence?: Pick<SessionLog, "clips">,
			workedOn?: string,
		): Promise<string | null> => {
			const clips = evidence?.clips ?? []
			// Server first, unlike the other writes here. An entry's timelapses are checked against Lapse, and a refusal is something the maker has to fix in the sheet – patching the trail first would show a node done for an entry that was never saved.
			const route = routeOf(id)
			// Without a route there is no server row to write, and a local-only entry would read as saved until the next refresh dropped it. Refuse, as editSession does.
			if (!route) return "This step has no project to log against yet. Refresh and try again."
			let res: Response
			try {
				res = await fetch(`/api/projects/${route.projectId}/sessions`, {
					body: JSON.stringify({
						content: body,
						hoursClaimed: round2(minutes / 60),
						phase: route.phase,
						// Only sent when the maker chose a day, so an entry for today goes exactly as it did before.
						...(workedOn ? { workedOn } : {}),
						timelapses: clips.map(lapseId => ({ lapseId })),
						// The journal's first line stands in for a title. The form asks for one piece of writing, and inventing a second field to satisfy the column would put a box on screen that exists only because of the schema.
						title: body.trim().split("\n")[0]?.slice(0, 200) || DEFAULT_SESSION_TITLE,
					}),
					headers: { "content-type": "application/json" },
					method: "POST",
				})
			} catch {
				return "Could not reach the server. Your entry is still here. Try again."
			}
			if (!res.ok) {
				const err: unknown = await res.json().catch(() => null)
				return errorMessage(err, "The entry was not saved. Try again.")
			}

			setFacts(f => {
				const prev = { ...EMPTY, ...f.progress[id] }
				const entry: SessionLog = {
					at: Date.now(),
					body,
					clips,
					id: `${id}-s${prev.log.length + 1}`,
					minutes,
				}
				return {
					...f,
					progress: {
						...f.progress,
						[id]: {
							...prev,
							at: prev.at ?? Date.now(),
							done: true,
							log: [...prev.log, entry],
							minutes: prev.minutes + minutes,
						},
					},
				}
			})
			router.refresh()
			return null
		},
		[routeOf, router, setFacts],
	)

	/**
	 * Change a finished entry's words, hours, and timelapses. The node stays where it is – this is the same session, corrected, not another one.
	 *
	 * Server first, like logSession: the server can refuse (an entry a reviewer has already put hours on, a week in review or passed, a timelapse that is not yours or already backs another entry), and an edit shown as saved that quietly reverts on the next refresh is worse than a sheet that says why it did not take.
	 */
	const editSession = useCallback(
		async (
			id: string,
			minutes: number,
			body: string,
			evidence?: Pick<SessionLog, "clips">,
			workedOn?: string,
		): Promise<string | null> => {
			const clips = evidence?.clips ?? []
			const route = routeOf(id)
			const entry = facts.progress[id]?.log[0]
			if (!route || !entry) return "That entry could not be found. Refresh and try again."
			let res: Response
			try {
				res = await fetch(`/api/projects/${route.projectId}/sessions/${entry.id}`, {
					body: JSON.stringify({
						content: body,
						hoursClaimed: round2(minutes / 60),
						// Only sent when the day actually moved: the server checks a move against the program week, and an older entry that stays on its day must not be refused for it.
						...(workedOn ? { workedOn } : {}),
						timelapses: clips.map(lapseId => ({ lapseId })),
						title: body.trim().split("\n")[0]?.slice(0, 200) || DEFAULT_SESSION_TITLE,
					}),
					headers: { "content-type": "application/json" },
					method: "PATCH",
				})
			} catch {
				return "Could not reach the server. Your changes are still here. Try again."
			}
			if (!res.ok) {
				const err: unknown = await res.json().catch(() => null)
				return errorMessage(err, "The entry was not saved. Try again.")
			}
			setFacts(f => {
				const prev = { ...EMPTY, ...f.progress[id] }
				return {
					...f,
					progress: {
						...f.progress,
						[id]: {
							...prev,
							log: prev.log.map((l, i) => (i === 0 ? { ...l, body, clips, minutes } : l)),
							minutes,
						},
					},
				}
			})
			router.refresh()
			return null
		},
		[routeOf, facts.progress, router, setFacts],
	)

	return { editSession, logSession }
}
