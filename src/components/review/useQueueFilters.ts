"use client"

import type { Route } from "next"
import { useRouter } from "next/navigation"
import { useOptimistic, useTransition } from "react"

/**
 * The optimistic filter state both queues drive their controls with.
 *
 * The controls show what was picked straight away, and each change builds on the last pick rather than on the filters the server last rendered: a render takes a few seconds, and in that gap a picker would otherwise snap back and a second change would undo the first. `adjust` is the queue's own cross-field rule (the T2 queue clearing its sender when the status leaves "sent").
 */
export function useQueueFilters<F extends object>(
	rendered: F,
	hrefFor: (filters: F) => Route,
	adjust?: (next: F) => F,
): { filters: F; pending: boolean; set(patch: Partial<F>): void } {
	const router = useRouter()
	const [pending, startTransition] = useTransition()
	const [filters, pick] = useOptimistic(rendered)

	const set = (patch: Partial<F>): void => {
		let next = { ...filters, ...patch }
		if (adjust) next = adjust(next)
		startTransition(() => {
			pick(next)
			router.push(hrefFor(next))
		})
	}

	return { filters, pending, set }
}
