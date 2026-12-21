"use client"

import { useRouter } from "next/navigation"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { ParticipantGoal } from "@/lib/enums"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import { COINS_PER_HOUR, printerById } from "./config/printers"
import type { StoreSnapshot } from "./queries/store"
import { useStoreCeremony } from "./store-ceremony"
import { useProjectWrites } from "./store-project-writes"
import type { Ctx, PrinterPace, SharePost, UiCtx } from "./store-types"
import { useStoreWrites } from "./store-writes"
import { deriveTrail } from "./trail"

export type { PostReelResult, PrinterPace, ProjectPatch, SharePost, UiCtx } from "./store-types"

/**
 * The trail's store, backed by the database.
 *
 * ## The split
 *
 * Facts come from the server, as a `StoreSnapshot` loaded once per navigation by the `(app)` layout: projects, checkpoint states, coins, streak, goal. Ceremony stays in `localStorage`: whether the cinematic has played, how far the tab tour got, whether the Doomscroller rail is open. Nobody else ever needs to read the ceremony, and a new laptop replaying the intro is a feature rather than a bug.
 *
 * ## Why the derivation did not change
 *
 * Everything below `weeks` – the shape of a week, which node is live, what is locked and why – is computed exactly as it was when the data was a toy, by `curriculum.checkpointsFor`. The server says which checkpoints are done and with what; it does not say what a week looks like. A second checkpoint engine on the server would have been a second answer to "have I finished this week", and the first time the two disagreed the trail would have lied to someone about work they had really done.
 *
 * ## Writes
 *
 * Every mutation posts to the API and then asks Next to re-render the layout, which reloads the snapshot. Each one also patches local state first, because a round trip to Postgres between clicking a node and seeing it fill is long enough to feel broken – and if the request fails the refresh puts the truth back.
 */

const StoreContext = createContext<Ctx | null>(null)
const StoreUiContext = createContext<UiCtx | null>(null)

export function StoreProvider({ snapshot, children }: { snapshot: StoreSnapshot; children: ReactNode }) {
	const router = useRouter()

	// Server state as the starting point, patched locally while a write is in flight. Re-seeded from props during render rather than in an effect: an effect would paint one frame of stale data every time a refresh lands.
	const [facts, setFacts] = useState<StoreSnapshot>(snapshot)
	const [seen, setSeen] = useState<StoreSnapshot>(snapshot)
	// The clock the week locks read. Seeded from the server's, so the first paint matches the server render, and moved on only when a week closes.
	const [now, setNow] = useState(snapshot.now)
	if (seen !== snapshot) {
		setSeen(snapshot)
		setFacts(snapshot)
		setNow(snapshot.now)
	}

	// A trail left open over midnight greys a closing week out, and opens a starting one, on the stroke of it rather than on the next navigation. Timers top out at about 24.8 days, so a moment further off than that just re-arms when this one fires.
	useEffect(() => {
		const [next] = [
			...Object.values(facts.weekClosesAt),
			...Object.values(facts.weekOpensAt),
			...Object.values(facts.warmups).map(w => w.closesAt),
		]
			.filter(at => at > now)
			.toSorted((a, b) => a - b)
		if (next === undefined) return
		const t = window.setTimeout(() => setNow(Date.now()), Math.min(next - now, 2 ** 31 - 1))
		return () => window.clearTimeout(t)
	}, [facts.weekClosesAt, facts.weekOpensAt, facts.warmups, now])

	const trail = useMemo(() => deriveTrail(facts, now), [facts, now])
	const {
		allCheckpoints,
		currentCheckpointId,
		deadlineOf,
		designClosed,
		designDeadline,
		designDeadlineAt,
		designDeadlinePassed,
		hackatimeStale,
		hoursOf,
		isHeld,
		isPassed,
		isUnlocked,
		lockReason,
		overlapUnchecked,
		passedOf,
		pendingCoins,
		phaseStatusOf,
		stateOf,
		statusOf,
		totalHours,
		warmupDeadline,
		warmupWeekOf,
		weekClosesAtMs,
		weekDeadline,
		weekExtension,
		weekHours,
		weekOf,
		weekOfCheckpoint,
		weekOpensOn,
		weekPassed,
		weekStarted,
		weekSubmitted,
		weeks,
	} = trail

	const [openCheckpoint, setOpenCheckpoint] = useState<string | null>(null)
	const [sharePost, setSharePost] = useState<SharePost | null>(null)
	const [submittedReceipt, setSubmittedReceipt] = useState<string | null>(null)
	const [tourStep, setTourStep] = useState(0)
	const refreshWeeks = useCallback(() => setNow(Date.now()), [])
	const ceremony = useStoreCeremony({
		isAdmin: facts.viewer.isAdmin,
		onboardingDone: facts.onboardingDone,
		onFreestylePreviewChange: refreshWeeks,
		weekOneStarted: weekStarted(1),
	})
	const {
		bypassCheckpoint,
		bypassLocks,
		finishTour,
		hydrated,
		isBypassed,
		phase,
		previewFreestyle,
		reducedMotion,
		resetCeremony,
		reseedCeremony,
		setBypassLocks,
		setDoomscroller,
		setPhase,
		setPreviewFreestyle,
	} = ceremony

	/**
	 * Replay the first run.
	 *
	 * Ceremony only. It cannot un-log a session or un-post a reel, and pretending otherwise would be the more surprising behaviour: the trail comes back exactly as it was, with the intro playing over it.
	 */
	const reset = useCallback(() => {
		resetCeremony()
		setTourStep(0)
		setOpenCheckpoint(null)
	}, [resetCeremony])

	/**
	 * The full redo, for admins checking the flow. The server clears the answers first; only then is the ceremony reseeded, and without `replaying`, so once the refreshed snapshot says onboarding is not done the intro runs on into the setup checkpoint as it would for someone new.
	 */
	const redoOnboarding = useCallback(async (): Promise<string | null> => {
		try {
			await rpc.onboarding.reset()
		} catch (err) {
			return rpcErrorCode(err)
				? rpcErrorMessage(err, "Could not reset onboarding. Try again.")
				: "Could not reach the server. Nothing was reset, so try again."
		}
		setFacts(f => ({ ...f, onboardingDone: false }))
		reseedCeremony()
		setTourStep(0)
		setOpenCheckpoint(null)
		router.refresh()
		return null
	}, [reseedCeremony, router])

	// What the trail lets you click. An admin bypassing the locks, all of them or one node, can open anything; the server still has the last word on whatever is saved from a node opened that way. "Start here" keeps to the real rules above.
	const isOpen = useCallback(
		(id: string) => bypassLocks || isBypassed(id) || isUnlocked(id),
		[bypassLocks, isBypassed, isUnlocked],
	)

	const { addProject, ensureProject, linkSyncRepoToProject, setProjectRepo, setProjectTier, updateProject } =
		useProjectWrites({ facts, router, setFacts })

	const {
		complete,
		editSession,
		finishOnboarding,
		logSession,
		postReel,
		setParticipantGoal,
		submitPhase,
		unsubmitPhase,
	} = useStoreWrites({ facts, router, setFacts })

	// The context value is rebuilt only when one of its members changes, so it keeps its identity across the re-renders the provider takes for reasons of its own. Without that, every consumer of the store re-renders on every navigation, because the provider re-renders with the layout.
	const value = useMemo<Ctx>(
		() => ({
			...facts,
			addProject,
			allCheckpoints,
			bypassCheckpoint,
			bypassLocks,
			complete,
			currentCheckpointId,
			deadlineOf,
			designClosed,
			designDeadline,
			designDeadlineAt,
			designDeadlinePassed,
			editSession,
			ensureProject,
			finishOnboarding,
			hackatimeStale,
			hoursOf,
			isHeld,
			isPassed,
			isUnlocked: isOpen,
			linkSyncRepoToProject,
			lockReason,
			logSession,
			overlapUnchecked,
			passedOf,
			pendingCoins,
			phaseStatusOf,
			postReel,
			// A printer can be paid for out of either pot, so the goal tracker reads the total. Everything else in the shop takes `coins` alone.
			printerFund: facts.coins + facts.bankedCoins,
			setBypassLocks,
			setParticipantGoal,
			setProjectRepo,
			setProjectTier,
			stateOf,
			statusOf,
			submitPhase,
			totalHours,
			unsubmitPhase,
			updateProject,
			warmupDeadline,
			warmupWeekOf,
			weekClosesAtMs,
			weekDeadline,
			weekExtension,
			weekHours,
			weekOf,
			weekOfCheckpoint,
			weekOpensOn,
			weekPassed,
			weekStarted,
			weekSubmitted,
			weeks,
		}),
		[
			addProject,
			allCheckpoints,
			bypassCheckpoint,
			bypassLocks,
			complete,
			currentCheckpointId,
			deadlineOf,
			designClosed,
			designDeadline,
			designDeadlineAt,
			designDeadlinePassed,
			editSession,
			ensureProject,
			facts,
			finishOnboarding,
			hackatimeStale,
			hoursOf,
			isHeld,
			isOpen,
			isPassed,
			linkSyncRepoToProject,
			lockReason,
			logSession,
			overlapUnchecked,
			passedOf,
			pendingCoins,
			phaseStatusOf,
			postReel,
			setBypassLocks,
			setParticipantGoal,
			setProjectRepo,
			setProjectTier,
			stateOf,
			statusOf,
			submitPhase,
			totalHours,
			unsubmitPhase,
			updateProject,
			warmupDeadline,
			warmupWeekOf,
			weekClosesAtMs,
			weekDeadline,
			weekExtension,
			weekHours,
			weekOf,
			weekOfCheckpoint,
			weekOpensOn,
			weekPassed,
			weeks,
			weekStarted,
			weekSubmitted,
		],
	)

	// Separate from the facts above, so a modal opening or the tour moving does not rebuild the value every trail component reads.
	const ui = useMemo<UiCtx>(
		() => ({
			doomscrollerOpen: ceremony.doomscrollerOpen,
			finishTour,
			hydrated,
			openCheckpoint,
			phase,
			previewFreestyle,
			redoOnboarding,
			reducedMotion,
			reset,
			setDoomscroller,
			setOpenCheckpoint,
			setPhase,
			setPreviewFreestyle,
			setSharePost,
			setSubmittedReceipt,
			setTourStep,
			sharePost,
			submittedReceipt,
			tourStep,
		}),
		[
			ceremony.doomscrollerOpen,
			finishTour,
			hydrated,
			openCheckpoint,
			phase,
			previewFreestyle,
			reducedMotion,
			redoOnboarding,
			reset,
			setDoomscroller,
			setOpenCheckpoint,
			setPhase,
			setPreviewFreestyle,
			setSharePost,
			setSubmittedReceipt,
			setTourStep,
			sharePost,
			submittedReceipt,
			tourStep,
		],
	)

	return (
		<StoreContext.Provider value={value}>
			<StoreUiContext.Provider value={ui}>{children}</StoreUiContext.Provider>
		</StoreContext.Provider>
	)
}

export function useStore(): Ctx {
	const ctx = useContext(StoreContext)
	if (!ctx) throw new Error("useStore must be used inside StoreProvider")
	return ctx
}

/** The browser-only half of the store: what is open, and the first-run ceremony. */
export function useStoreUi(): UiCtx {
	const ctx = useContext(StoreUiContext)
	if (!ctx) throw new Error("useStoreUi must be used inside StoreProvider")
	return ctx
}

/**
 * How someone is doing against the printer they are saving for, for the two places that have to say so.
 *
 * One definition rather than two, because the goal sheet and the new-project sheet both ask the same two questions – what pace does this machine need, and has any week already closed without being approved – and the answer has to be the same in both or the platform is arguing with itself about whether somebody is behind.
 *
 * Only a printer has a pace. A funding-only answer returns a null printer rather than a default machine, so a caller that has not checked falls back to its own wording instead of warning someone about a goal they never set.
 */
export function usePrinterPace(): PrinterPace {
	const { goalId, participantGoal, weeks, weekPassed, statusOf } = useStore()
	const printer = participantGoal === null || participantGoal === ParticipantGoal.PRINTER ? printerById(goalId) : null
	// A week that closed while still a draft holds nothing reviewable, and a rejected one was decided against; neither will pay now. A week in review, or one sent back for changes, is deliberately not counted: it can still be decided and still pay, and telling someone they are behind on a week a reviewer has not opened yet is a nag with no action behind it.
	const missedWeeks = weeks
		.filter(w => weekPassed(w.id) && (statusOf(w) === "draft" || statusOf(w) === "rejected"))
		.map(w => w.id)
		.toReversed()
	return { missedWeeks, perWeekCoins: printer ? Math.round(printer.paceHours * COINS_PER_HOUR) : 0, printer }
}

/**
 * The weeks a maker has behind them, as they would say it: "Week 2", "Weeks 2 and 4", "Weeks 1, 2 and 4". Newest first, because the most recent miss is the one they remember.
 */
export function weekListPhrase(weeks: readonly number[]): string {
	const parts = weeks.map(String)
	if (parts.length === 0) return "No weeks"
	if (parts.length === 1) return `Week ${parts[0]}`
	return `Weeks ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}
