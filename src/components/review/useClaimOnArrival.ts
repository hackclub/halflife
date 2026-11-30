"use client"

import { useEffect } from "react"
import { useReviewRuntime } from "@/components/review/runtime"
import { replaceAddress } from "@/components/review/shipRoutes"

/**
 * Arriving from the ship before – a decision, a skip or "n" (see `nextShipHref`) – claims this ship straight away.
 *
 * The flag comes off the address first, so a reload or a second effect run does not claim again. A ship that cannot be claimed – taken in the meantime, decided, or not in review – is passed over for the one after it, carrying the flag on, and replaced in history so going back does not land on it.
 */
export function useClaimOnArrival({
	canClaim,
	claim,
	mine,
	nextHref,
}: {
	canClaim: boolean
	claim(): Promise<boolean>
	mine: boolean
	nextHref: string
}): void {
	const runtime = useReviewRuntime()
	useEffect(() => {
		const url = new URL(location.href)
		if (!url.searchParams.has("claim")) return
		url.searchParams.delete("claim")
		replaceAddress(url)
		if (mine) return
		const moveOn = (): void => runtime.replace(nextHref)
		if (!canClaim) {
			moveOn()
			return
		}
		void (async () => {
			if (!(await claim())) moveOn()
		})()
	}, [canClaim, claim, mine, nextHref, runtime])
}
