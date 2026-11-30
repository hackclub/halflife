"use client"

import { useEffect, useMemo, useState } from "react"
import { errorMessage, refusalMessage } from "@/lib/api-error"
import { bomTotalUsd } from "@/lib/bom-policy"
import type { BomLine } from "@/lib/bom-schema"
import { BomResponseSchema } from "./checkpoint-shared"

export interface SubmitBom {
	bom: { items: BomLine[]; taxShippingUsd: number } | null
	bomError: string | null
	bomTotal: number
}

/**
 * The project's own parts list, as kept on its page – read fresh when the sheet opens, because it is edited there and this is the moment it is handed in. Null while it loads; the cart total reads zero until then.
 */
export function useSubmitBom(isBuild: boolean, projectId: string | undefined): SubmitBom {
	const [bom, setBom] = useState<{ items: BomLine[]; taxShippingUsd: number } | null>(null)
	const [bomError, setBomError] = useState<string | null>(null)
	useEffect(() => {
		if (isBuild || !projectId) return
		let live = true
		void (async () => {
			try {
				const res = await fetch(`/api/projects/${projectId}/bom`, { cache: "no-store" })
				const payload: unknown = await res.json().catch(() => null)
				if (!res.ok) throw new Error(errorMessage(payload, refusalMessage(res.status, "Could not load the parts list")))
				const parsed = BomResponseSchema.safeParse(payload)
				if (!parsed.success) throw new Error("The parts list came back unreadable. Try again.")
				if (live) setBom({ items: parsed.data.items, taxShippingUsd: parsed.data.taxShippingUsd })
			} catch (err) {
				if (live) setBomError(err instanceof Error ? err.message : String(err))
			}
		})()
		return () => {
			live = false
		}
	}, [isBuild, projectId]) // the id is the input
	// The same arithmetic the submit gate reads (lib/bom-policy), so the total on screen is the total being held to.
	const bomTotal = useMemo(() => bomTotalUsd(bom?.items ?? [], bom?.taxShippingUsd), [bom])
	return { bom, bomError, bomTotal }
}
