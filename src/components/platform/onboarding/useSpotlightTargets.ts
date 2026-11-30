"use client"

import { useCallback, useEffect, useRef, useState } from "react"

export interface Rect {
	height: number
	left: number
	top: number
	width: number
}

export interface SpotlightTargets {
	alsoRect: Rect | null
	rect: Rect | null
}

function firstVisible(selector: string): HTMLElement | null {
	if (!selector) return null
	const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector))
	return nodes.find(n => n.getBoundingClientRect().width > 0) ?? null
}

const same = (a: Rect | null, b: Rect | null) =>
	a === b
	|| (a !== null && b !== null && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height)

/**
 * Where a step's two targets sit on screen, re-measured as the page scrolls and resizes. Each rect is padded out to the size of the highlight; a target that is not on screen yields no rect.
 */
export function useSpotlightTargets(selector: string, also: string | undefined, pad: number): SpotlightTargets {
	const [rect, setRect] = useState<Rect | null>(null)
	const [alsoRect, setAlsoRect] = useState<Rect | null>(null)
	const raf = useRef(0)
	const until = useRef(0)

	const measure = useCallback(() => {
		const el = firstVisible(selector)
		// Hold the last known position rather than blanking: a step whose target is missing at this breakpoint should not make the highlight disappear and re-enter, it should just stay put.
		if (el) {
			const r = el.getBoundingClientRect()
			const next = {
				height: Math.round(r.height + pad * 2),
				left: Math.round(r.left - pad),
				top: Math.round(r.top - pad),
				width: Math.round(r.width + pad * 2),
			}
			setRect(prev => (same(prev, next) ? prev : next))
		}

		// The second target is cleared when it goes, unlike the first. It is a panel that can be closed and a rail that disappears with the viewport, so a stale hole would sit over live page rather than over the thing it was cut for.
		const other = also ? firstVisible(also) : null
		if (!other) {
			setAlsoRect(prev => (prev === null ? prev : null))
			return
		}
		const r = other.getBoundingClientRect()
		const next = {
			height: Math.round(r.height + pad * 2),
			left: Math.round(r.left - pad),
			top: Math.round(r.top - pad),
			width: Math.round(r.width + pad * 2),
		}
		setAlsoRect(prev => (same(prev, next) ? prev : next))
	}, [selector, also, pad])

	/**
	 * Follow the target for a bounded window rather than forever. A permanent measure loop re-triggers the CSS transition on every frame, which pins it at time zero and leaves the highlight stranded between two steps.
	 */
	const follow = useCallback(() => {
		until.current = performance.now() + 900
		if (raf.current) return
		const loop = (now: number) => {
			measure()
			raf.current = now < until.current ? window.requestAnimationFrame(loop) : 0
		}
		raf.current = window.requestAnimationFrame(loop)
	}, [measure])

	useEffect(() => {
		firstVisible(selector)?.scrollIntoView({ behavior: "smooth", block: "center" })
		follow()
		const onMove = () => follow()
		window.addEventListener("scroll", onMove, true)
		window.addEventListener("resize", onMove)
		return () => {
			window.removeEventListener("scroll", onMove, true)
			window.removeEventListener("resize", onMove)
			window.cancelAnimationFrame(raf.current)
			raf.current = 0
		}
	}, [selector, follow])

	return { alsoRect, rect }
}
