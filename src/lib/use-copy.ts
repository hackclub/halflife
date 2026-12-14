"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Copy-to-clipboard state for click-to-copy affordances: which target just copied (or just failed), clearing itself after a moment.
 *
 * One hook instead of the copy each surface was writing: unkeyed callers check `copiedKey !== null`, keyed ones (two copy buttons in one modal) pass a key and compare against it. The reset timer is cleaned up on re-copy and unmount, which the hand-rolled versions intermittently forgot.
 */
export function useCopyState(resetMs = 1800): {
	copy(text: string, key?: string): Promise<void>
	copiedKey: string | null
	failedKey: string | null
} {
	const [copiedKey, setCopiedKey] = useState<string | null>(null)
	const [failedKey, setFailedKey] = useState<string | null>(null)
	const timer = useRef<number | undefined>(undefined)

	const clear = useCallback((): void => {
		setCopiedKey(null)
		setFailedKey(null)
	}, [])

	useEffect(() => () => window.clearTimeout(timer.current), [])

	// The timer restarts here rather than in an effect on the key: copying the same key twice leaves the
	// state value unchanged, so an effect would not rerun and the feedback could clear moments after the
	// second click.
	const copy = useCallback(
		async (text: string, key = ""): Promise<void> => {
			try {
				await navigator.clipboard.writeText(text)
				setFailedKey(null)
				setCopiedKey(key)
			} catch {
				setCopiedKey(null)
				setFailedKey(key)
			}
			window.clearTimeout(timer.current)
			timer.current = window.setTimeout(clear, resetMs)
		},
		[clear, resetMs],
	)

	return { copiedKey, copy, failedKey }
}
