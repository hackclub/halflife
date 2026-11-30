"use client"

import { useEffect } from "react"
import { readStored, writeStored } from "@/lib/browser-state"

/**
 * Puts the review's scroll box back where it was when `router.refresh()` – which every deflation autosave runs – falls back to a full page load (see `useReviewTab`).
 *
 * The box is `#app-main`, not the window (see "Half Life" in styles/app.css), so the browser's own restoration leaves it at the top. The position is written on pagehide and only read back by a load a few seconds later. Images and players load after mount, so the position is kept trying as the box grows, until it is reached, the reviewer scrolls, or a few seconds pass.
 */
export function useKeepScrollAcrossReload(shipId: string): void {
	useEffect(() => {
		const main = document.querySelector<HTMLElement>("#app-main")
		if (!main) return
		const key = `halflife:review-scroll:${shipId}`
		const onHide = (): void => writeStored(key, `${Date.now()}:${main.scrollTop}`)
		window.addEventListener("pagehide", onHide)

		let stop = (): void => {}
		const [at = 0, top = 0] = (readStored(key) ?? "").split(":").map(Number)
		writeStored(key, null)
		if (top > 0 && Date.now() - at < 10_000) {
			const restore = (): void => {
				main.scrollTop = top
				if (main.scrollTop >= top - 1) stop()
			}
			const grow = new ResizeObserver(restore)
			for (const child of main.children) grow.observe(child)
			const timer = window.setTimeout(() => stop(), 5000)
			stop = () => {
				grow.disconnect()
				window.clearTimeout(timer)
				main.removeEventListener("wheel", stop)
				main.removeEventListener("touchstart", stop)
				main.removeEventListener("keydown", stop)
			}
			main.addEventListener("wheel", stop, { passive: true })
			main.addEventListener("touchstart", stop, { passive: true })
			main.addEventListener("keydown", stop)
			restore()
		}
		return () => {
			stop()
			window.removeEventListener("pagehide", onHide)
		}
	}, [shipId])
}
