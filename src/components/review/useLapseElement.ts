"use client"

import { type RefObject, useEffect, useRef, useState } from "react"
import type { LapseVideo } from "@/components/review/lapse"

const MEDIA_EVENTS: readonly string[] = Object.freeze([
	"play",
	"pause",
	"ended",
	"timeupdate",
	"ratechange",
	"loadedmetadata",
	"durationchange",
	"progress",
	"seeked",
])
const READY_EVENTS: readonly string[] = Object.freeze(["playing", "canplay", "seeked"])

function readDuration(video: HTMLVideoElement): number {
	if (Number.isFinite(video.duration) && video.duration > 0) return video.duration
	if (video.seekable.length > 0) {
		const end = video.seekable.end(video.seekable.length - 1)
		if (Number.isFinite(end) && end > 0) return end
	}
	return 0
}

function readBufferedEnd(video: HTMLVideoElement): number {
	const t = video.currentTime
	for (let i = 0; i < video.buffered.length; i++)
		if (video.buffered.start(i) <= t + 0.05 && video.buffered.end(i) >= t) return video.buffered.end(i)
	return 0
}

export interface LapseElement {
	buffered: number
	duration: number
	elRef: RefObject<HTMLVideoElement | null>
	ended: boolean
	playing: boolean
	rate: number
	setTime(next: number): void
	time: number
	waiting: boolean
}

/** The timelapse's <video>, moved into the player's host while it is open, and what the element reports back: playing, time, duration, buffering and speed. */
export function useLapseElement({
	media,
	open,
	video,
}: {
	media: RefObject<HTMLDivElement | null>
	open: boolean
	video: LapseVideo | null
}): LapseElement {
	const [playing, setPlaying] = useState(false)
	const [ended, setEnded] = useState(false)
	const [waiting, setWaiting] = useState(false)
	const [time, setTime] = useState(0)
	const [duration, setDuration] = useState(0)
	const [buffered, setBuffered] = useState(0)
	const [rate, setRate] = useState(1)
	// The <video> the controls drive, in a ref: seeking and changing speed write to it, which a value held in state must not be.
	const elRef = useRef<HTMLVideoElement | null>(null)
	const hasVideo = video !== null

	useEffect(() => {
		const host = media.current
		if (!open || !video || !host) return
		const { element } = video
		const sync = (): void => {
			setPlaying(!element.paused && !element.ended)
			setEnded(element.ended)
			setTime(element.currentTime)
			setDuration(readDuration(element))
			setBuffered(readBufferedEnd(element))
			setRate(element.playbackRate)
		}
		const wait = (): void => setWaiting(true)
		const ready = (): void => setWaiting(false)
		elRef.current = element
		host.append(element)
		for (const event of MEDIA_EVENTS) element.addEventListener(event, sync)
		for (const event of READY_EVENTS) element.addEventListener(event, ready)
		element.addEventListener("waiting", wait)
		sync()
		return () => {
			for (const event of MEDIA_EVENTS) element.removeEventListener(event, sync)
			for (const event of READY_EVENTS) element.removeEventListener(event, ready)
			element.removeEventListener("waiting", wait)
			element.pause()
			element.remove()
			elRef.current = null
		}
	}, [media, open, video])

	useEffect(() => {
		if (!playing || !hasVideo) return
		let frame = requestAnimationFrame(function tick() {
			if (elRef.current) setTime(elRef.current.currentTime)
			frame = requestAnimationFrame(tick)
		})
		return () => cancelAnimationFrame(frame)
	}, [playing, hasVideo])

	return { buffered, duration, elRef, ended, playing, rate, setTime, time, waiting }
}
