"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { getNpsNudgeActive, subscribeNpsNudgeActive } from "@/components/platform/modals/nps-nudge"
import { parseDismissedAt } from "@/lib/address-reminder"
import { useStoredValue, writeStored } from "@/lib/browser-state"
import { useStore, useStoreUi } from "@/lib/store"

/** How long after coming back to the tab the answer may be asked again, so a return from HCA is not a second read per glance. */
const RECHECK_AFTER_MS = 30_000

/**
 * The shared shape of the two due reminders (address, identity): ask once on mount, re-ask when the maker returns from Hack Club Auth, snooze through the browser store, and wait its turn behind the ceremony, the goal question, an open checkpoint and the NPS prompt.
 *
 * What differs between them is only the storage key, the snooze length, the due rule and the check itself, all passed in. The derived `canShow` also reports through `onCanShow` when given, for the reminder another one waits on.
 */
export function useDueReminder({
	blocked = false,
	isDue,
	onCanShow,
	readNeeded,
	snoozeMs,
	storageKey,
	suppressed = false,
}: {
	blocked?: boolean
	isDue(dismissedAt: number | null, now: number): boolean
	onCanShow?(open: boolean): void
	readNeeded(): Promise<boolean | null>
	snoozeMs: number
	storageKey: string
	suppressed?: boolean
}): { canShow: boolean; snooze(): void } {
	const { participantGoal } = useStore()
	const { hydrated, openCheckpoint, phase } = useStoreUi()
	// Read through the browser store, so a dismissal on another tab counts here too and nothing has to copy storage into state.
	const dismissedAt = parseDismissedAt(useStoredValue(storageKey))
	const [needed, setNeeded] = useState(false)
	const [loaded, setLoaded] = useState(false)
	const [now, setNow] = useState(() => Date.now())
	const npsActive = useSyncExternalStore(subscribeNpsNudgeActive, getNpsNudgeActive, () => false)

	const snooze = useCallback((): void => {
		writeStored(storageKey, String(Date.now()))
	}, [storageKey])

	// The caller's check, read through a ref so the effects below run on mount / visibility only, never on the wrapper's identity.
	const readNeededRef = useRef(readNeeded)
	useEffect(() => {
		readNeededRef.current = readNeeded
	})

	useEffect(() => {
		let cancelled = false
		void (async () => {
			const result = await readNeededRef.current()
			if (cancelled) return
			if (result !== null) setNeeded(result)
			setLoaded(true)
		})()
		return () => {
			cancelled = true
		}
	}, [])

	// Someone leaving for HCA and coming back is the one moment the answer really can change; ask again then, but no more often than the throttle.
	useEffect(() => {
		if (!needed) return
		let lastChecked = Date.now()
		const onVisible = () => {
			if (document.visibilityState !== "visible" || Date.now() - lastChecked < RECHECK_AFTER_MS) return
			lastChecked = Date.now()
			void (async () => {
				const result = await readNeededRef.current()
				if (result !== null) setNeeded(result)
			})()
		}
		document.addEventListener("visibilitychange", onVisible)
		return () => document.removeEventListener("visibilitychange", onVisible)
	}, [needed])

	// Wake up exactly when a snooze runs out. `now` only moves then, so the reminder is derived rather than opened by an effect.
	useEffect(() => {
		if (dismissedAt === null) return
		const left = dismissedAt + snoozeMs - Date.now()
		if (left <= 0) return
		const timer = setTimeout(() => setNow(Date.now()), left)
		return () => clearTimeout(timer)
	}, [dismissedAt, snoozeMs])

	const ceremonyDone = hydrated && phase === "done"
	const due = isDue(dismissedAt, now)
	const canShow =
		loaded
		&& needed
		&& due
		&& !blocked
		&& ceremonyDone
		&& participantGoal !== null
		&& openCheckpoint === null
		&& !npsActive
		&& !suppressed

	useEffect(() => {
		onCanShow?.(canShow)
		return () => onCanShow?.(false)
	}, [canShow, onCanShow])

	return { canShow, snooze }
}
