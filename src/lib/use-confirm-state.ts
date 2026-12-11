"use client"

import { useEffect, useRef, useState } from "react"

export interface ConfirmOptions {
	/** The button that goes ahead. Defaults to "Continue". */
	confirmLabel?: string
	/** Ask for a line of text as well, such as a reason. The confirm button stays off until it is filled in. */
	input?: { label: string; placeholder?: string }
	message: string
	title: string
	/** A danger action gets the red button, so the reader sees what they are about to do. */
	tone?: "default" | "danger"
}

export interface PendingConfirm {
	options: ConfirmOptions
	resolve(value: string | null): void
}

/**
 * The pending/resolve state behind every `useConfirm`: the console's, the platform's and the review platform's renderers all draw the same promise, so the state lives once here.
 *
 * Two ways a caller used to hang forever, both closed here: asking twice resolved the first caller never, and unmounting with the dialog open resolved nobody. A superseded or unmounted request now resolves as a cancel (`null`), which is what every caller already treats a dismissal as.
 */
export function useConfirmState(): {
	close(value: string | null): void
	confirm(options: ConfirmOptions): Promise<string | null>
	pending: PendingConfirm | null
	setText(value: string): void
	text: string
} {
	const [pending, setPending] = useState<PendingConfirm | null>(null)
	const [text, setText] = useState("")
	const pendingRef = useRef<PendingConfirm | null>(null)

	useEffect(() => {
		pendingRef.current = pending
	}, [pending])

	// Unmounting with a dialog open resolves as a cancel rather than leaving the caller awaited forever.
	useEffect(() => () => pendingRef.current?.resolve(null), [])

	const confirm = (options: ConfirmOptions): Promise<string | null> => {
		pendingRef.current?.resolve(null)
		const { promise, resolve } = Promise.withResolvers<string | null>()
		const next: PendingConfirm = { options, resolve }
		pendingRef.current = next
		setText("")
		setPending(next)
		return promise
	}

	// Through the ref, not the state snapshot: a close wired up in the same render as its open still resolves the live request.
	const close = (value: string | null): void => {
		pendingRef.current?.resolve(value)
		pendingRef.current = null
		setPending(null)
	}

	return { close, confirm, pending, setText, text }
}
