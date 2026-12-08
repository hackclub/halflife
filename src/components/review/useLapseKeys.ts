"use client"

import { type RefObject, useEffect } from "react"
import { clamp, play } from "@/components/review/lapsePlayer"

/** One timelapse on the page: an uploaded video, or a Lapse player (whose <video> appears inside it once loaded). */
const LAPSE = ".entry__lapse-video, .lapse"

/**
 * Shift+← and Shift+→ move to the previous or next timelapse inside `root` and play it, pausing the rest.
 *
 * Captured on the window so they switch timelapses even while a player, which seeks with the bare arrows, has focus. Whichever timelapse was played last, by click or key, is where the arrows move on from.
 */
export function useLapseKeys(root: RefObject<HTMLElement | null>, active: boolean): void {
	useEffect(() => {
		const el = root.current
		if (!el || !active) return
		let current = -1
		const lapses = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(LAPSE)]
		const onPlay = (e: Event): void => {
			const t = e.target
			if (!(t instanceof Node)) return
			const i = lapses().findIndex(lapse => lapse.contains(t))
			if (i !== -1) current = i
		}
		const onKey = (e: KeyboardEvent): void => {
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
			if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return
			const t = e.target
			if (t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, select"))) return
			const list = lapses()
			if (list.length === 0) return
			e.preventDefault()
			e.stopPropagation()
			const next = clamp(current + (e.key === "ArrowRight" ? 1 : -1), 0, list.length - 1)
			if (next === current) return
			current = next
			for (const v of el.querySelectorAll("video")) v.pause()
			const lapse = list[next]
			if (!lapse) return
			lapse.scrollIntoView({ behavior: "smooth", block: "center" })
			const video = lapse instanceof HTMLVideoElement ? lapse : lapse.querySelector("video")
			if (!video) return
			;(lapse.querySelector<HTMLElement>(".lapse-player") ?? video).focus({ preventScroll: true })
			play(video)
		}
		el.addEventListener("play", onPlay, true)
		window.addEventListener("keydown", onKey, true)
		return () => {
			el.removeEventListener("play", onPlay, true)
			window.removeEventListener("keydown", onKey, true)
		}
	}, [root, active])
}
