"use client"

import { useEffect, useState } from "react"
import { isRecord } from "@/lib/unknown"

type PublicReelReferral = { state: "loading" } | { state: "ready"; link: string } | { state: "error" }

/**
 * The maker's referral link for the caption. Asked for only once they say yes: most people will not, and the lookup reaches the signup list.
 */
export function usePublicReelReferral(step: "ask" | "links" | "saved"): PublicReelReferral {
	const [referral, setReferral] = useState<PublicReelReferral>({ state: "loading" })

	useEffect(() => {
		if (step !== "links" || referral.state !== "loading") return
		let cancelled = false
		void (async () => {
			try {
				// A POST, because the route writes: reading a link assigns the referral code and records the address on the signup list.
				const res = await fetch("/api/me/referral", { cache: "no-store", method: "POST" })
				const body: unknown = await res.json().catch(() => null)
				if (cancelled) return
				setReferral(
					res.ok && isRecord(body) && typeof body.link === "string"
						? { link: body.link, state: "ready" }
						: { state: "error" },
				)
			} catch {
				if (!cancelled) setReferral({ state: "error" })
			}
		})()
		return () => {
			cancelled = true
		}
	}, [step, referral.state])

	return referral
}
