import { formatDuration } from "@/components/review/format"

export const SPEEDS: readonly number[] = Object.freeze([0.5, 1, 1.5, 2, 4])
export const STEP_SECONDS = 5
export const LONG_STEP_SECONDS = 10
export const FRAME_SECONDS = 1 / 30
export const IDLE_MS = 2500

export const clamp = (x: number, min: number, max: number): number => Math.min(Math.max(x, min), max)

export function clock(seconds: number): string {
	const s = Number.isFinite(seconds) ? Math.max(Math.floor(seconds), 0) : 0
	const h = Math.floor(s / 3600)
	const m = Math.floor((s % 3600) / 60)
	const sec = String(s % 60).padStart(2, "0")
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
}

export const span = (seconds: number): string =>
	seconds < 60 ? `${Math.max(Math.floor(seconds), 0)}s` : formatDuration(seconds)

export function play(element: HTMLVideoElement): void {
	void (async () => {
		try {
			await element.play()
		} catch {
			// A play() the browser refused (autoplay rules, a pause racing it) leaves the player paused, which the controls already show.
		}
	})()
}
