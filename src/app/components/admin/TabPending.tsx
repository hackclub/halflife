"use client"

import { usePathname, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"

/** A tab href as the path and query the router lands on, so a pending target can be compared with where the page now is. */
const targetOf = (href: string): string => {
	const url = new URL(href, window.location.origin)
	return `${url.pathname}${url.search}`
}

/**
 * The ghost selection on the page tabs, as the sidebar keeps for its own links: the tab being navigated to lights before the router swaps the page, so a slow route answers the click at once.
 *
 * The tabs are server-rendered, so no React state of this frame's can reach them – the class lands on the matching chip by DOM instead, the same side channel the Alt-held caps use. Clicks are caught at the window in capture phase, modified clicks left alone because they open elsewhere; keyboard jumps arrive as an `hl-tab-pending` event from TabKeys, which owns those shortcuts. The ghost stops when the route lands, on back/forward, or after six seconds if the navigation never lands – the sidebar's own terms, kept the same here so the two cannot drift apart in feel.
 */
export function TabPending() {
	const pathname = usePathname()
	// The query as a dep, not just a read: most tab rows change only the query, so without it the arrival check below never re-runs for them and the ghost outstays its landing until the timeout.
	const search = useSearchParams().toString()
	const [pending, setPending] = useState<string | null>(null)

	// A click or a keyboard jump lights its tab. The target is held as path-plus-query because several tab rows live on one path and differ only in the query.
	useEffect(() => {
		const light = (href: string): void => setPending(targetOf(href))
		const onCustom = (event: Event): void => {
			const detail: unknown = event instanceof CustomEvent ? event.detail : undefined
			if (typeof detail === "string" && detail) light(detail)
		}
		const onClick = (event: MouseEvent): void => {
			if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
			const anchor = event.target instanceof Element ? event.target.closest(".hl-tabs a") : null
			const href = anchor?.getAttribute("href")
			if (href) light(href)
		}
		window.addEventListener("hl-tab-pending", onCustom)
		window.addEventListener("click", onClick, true)
		return () => {
			window.removeEventListener("hl-tab-pending", onCustom)
			window.removeEventListener("click", onClick, true)
		}
	}, [])

	// The class on the chips, lit on the pending tab only until this page is the one it names – arriving clears the held target, by a tick so the clear lands after the lit page has painted.
	useEffect(() => {
		if (!pending) return
		const unlight = (): void => {
			for (const anchor of document.querySelectorAll(".hl-tabs a.hl-pending")) anchor.classList.remove("hl-pending")
		}
		const current = `${pathname ?? ""}${search ? `?${search}` : ""}`
		if (pathname && current === pending) {
			unlight()
			const timer = window.setTimeout(() => setPending(null), 0)
			return () => window.clearTimeout(timer)
		}
		for (const anchor of document.querySelectorAll(".hl-tabs a")) {
			const href = anchor.getAttribute("href")
			anchor.classList.toggle("hl-pending", href !== null && targetOf(href) === pending)
		}
		return unlight
	}, [pending, pathname, search])

	// The timeout and the back/forward clear, as on the sidebar: a navigation that never lands, or a page change with no click in between, must not leave a ghost lit.
	useEffect(() => {
		if (!pending) return
		const timer = window.setTimeout(() => setPending(null), 6000)
		const clear = (): void => setPending(null)
		window.addEventListener("popstate", clear)
		return () => {
			window.clearTimeout(timer)
			window.removeEventListener("popstate", clear)
		}
	}, [pending])

	return null
}
