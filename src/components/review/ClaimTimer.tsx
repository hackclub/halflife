"use client"

import { useState } from "react"
import { useNow } from "@/lib/browser-state"

/** How long a claim has left, ticking down. Fabricate's `ClaimTimer`, unchanged. */
export function ClaimTimer({ expiresAt }: { expiresAt: string }) {
	// The server render and first paint read the mount-time clock (as before); after hydration the shared ticker drives every row's countdown from one interval.
	// oxlint-disable-next-line react/hook-use-state -- mount-time fallback only; the setter is intentionally unused
	const [mountedAt] = useState(() => Date.now())
	const now = useNow()?.getTime() ?? mountedAt
	const left = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000))
	const expired = left === 0

	if (expired) return <span className="field__hint">claim expired</span>
	return (
		<span className="num" suppressHydrationWarning>
			{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left
		</span>
	)
}
