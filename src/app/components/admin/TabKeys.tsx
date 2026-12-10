"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { uncheckedRoute } from "@/lib/routes"
import { tabHotkeyIndex } from "./tab-hotkey"

/**
 * Lets `[` and `]` step through a page's tabs, in the order the chips above it are drawn, wrapping at either end; Alt and a tab's number (1 to 9, then 0 for the tenth – tabs past the tenth have none) jumps straight to it. A key typed into a field is left alone, and so is one pressed with a modifier.
 */
export function TabKeys({ current, hrefs }: Readonly<{ current: string; hrefs: string[] }>) {
	const router = useRouter()

	useEffect(() => {
		// A jump lights the destination tab as a ghost before the route lands, by the same signal a click on the tab sends.
		const go = (href: string): void => {
			window.dispatchEvent(new CustomEvent("hl-tab-pending", { detail: href }))
			router.push(uncheckedRoute(href))
		}
		const onKey = (event: KeyboardEvent) => {
			// Holding a key repeats it; one press moves one tab, so a held key must not push a route per repeat.
			if (event.repeat) return
			// Alt and the number the chip shows, by the order the chips are drawn.
			if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
				const tabIndex = tabHotkeyIndex(event.key, event.code)
				const href = tabIndex === undefined ? undefined : hrefs[tabIndex]
				if (href === undefined) return
				event.preventDefault()
				go(href)
				return
			}
			if (event.key !== "[" && event.key !== "]") return
			if (event.metaKey || event.ctrlKey || event.altKey) return
			const { target } = event
			if (
				target instanceof HTMLElement
				&& (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))
			)
				return

			const index = hrefs.indexOf(current)
			if (index === -1 || hrefs.length < 2) return
			const step = event.key === "]" ? 1 : -1
			const href = hrefs[(index + step + hrefs.length) % hrefs.length]
			if (href === undefined) return
			event.preventDefault()
			go(href)
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [current, hrefs, router])

	return null
}
