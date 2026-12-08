"use client"

import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react"
import {
	clamp,
	FRAME_SECONDS,
	IDLE_MS,
	LONG_STEP_SECONDS,
	play,
	SPEEDS,
	STEP_SECONDS,
} from "@/components/review/lapsePlayer"

export interface LapseControls {
	fullscreen(): void
	idle: boolean
	onKeyDown(e: KeyboardEvent<HTMLDivElement>): void
	seek(to: number): void
	setIdle(next: boolean): void
	setSpeed(next: number | undefined): void
	togglePlay(): void
	wake(): void
}

/** The player's controls: what the buttons, keys and pointer do to the element, and when the chrome goes idle while it plays. */
export function useLapseControls({
	duration,
	elRef,
	player,
	rate,
	setTime,
	time,
}: {
	duration: number
	elRef: RefObject<HTMLVideoElement | null>
	player: RefObject<HTMLDivElement | null>
	rate: number
	setTime(next: number): void
	time: number
}): LapseControls {
	const [idle, setIdle] = useState(false)
	const idleTimer = useRef<number>(undefined)

	useEffect(() => () => window.clearTimeout(idleTimer.current), [])

	function wake(): void {
		setIdle(false)
		window.clearTimeout(idleTimer.current)
		idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS)
	}

	function togglePlay(): void {
		const el = elRef.current
		if (!el) return
		player.current?.focus({ preventScroll: true })
		if (el.paused || el.ended) {
			if (el.ended || (duration > 0 && el.currentTime >= duration - 0.05)) el.currentTime = 0
			play(el)
		} else el.pause()
	}

	function seek(to: number): void {
		const el = elRef.current
		if (!el) return
		el.currentTime = clamp(to, 0, duration)
		setTime(el.currentTime)
	}

	function setSpeed(next: number | undefined): void {
		if (elRef.current && next !== undefined) elRef.current.playbackRate = next
	}

	function stepSpeed(by: 1 | -1): void {
		const i = SPEEDS.indexOf(rate)
		setSpeed(SPEEDS[clamp((i === -1 ? 1 : i) + by, 0, SPEEDS.length - 1)])
	}

	function fullscreen(): void {
		if (document.fullscreenElement) void document.exitFullscreen()
		else void player.current?.requestFullscreen()
	}

	function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
		if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return
		const k = e.key
		if (k === " " || k === "k") togglePlay()
		// Shift with an arrow switches timelapses instead (see useLapseKeys).
		else if (k === "ArrowLeft" && !e.shiftKey) seek(time - STEP_SECONDS)
		else if (k === "ArrowRight" && !e.shiftKey) seek(time + STEP_SECONDS)
		else if (k === "j") seek(time - LONG_STEP_SECONDS)
		else if (k === "l") seek(time + LONG_STEP_SECONDS)
		else if (k === "," || k === ".") {
			elRef.current?.pause()
			seek(time + (k === "," ? -FRAME_SECONDS : FRAME_SECONDS))
		} else if (k === "<") stepSpeed(-1)
		else if (k === ">") stepSpeed(1)
		else if (k === "Home") seek(0)
		else if (k === "End") seek(duration)
		else if (k === "f") fullscreen()
		else if (/^[0-9]$/.test(k)) seek((Number(k) / 10) * duration)
		else return
		e.preventDefault()
		wake()
	}

	return { fullscreen, idle, onKeyDown, seek, setIdle, setSpeed, togglePlay, wake }
}
