"use client"

import { useEffect, useState } from "react"
import { rpc } from "@/lib/rpc/client"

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
				// A write procedure, because reading a link assigns the referral code and records the address on the signup list.
				const { link } = await rpc.me.referralLink()
				if (!cancelled) setReferral({ link, state: "ready" })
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
