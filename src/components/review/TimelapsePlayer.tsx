"use client"

import { useEffect, useRef, useState } from "react"
import { formatDuration } from "@/components/review/format"
import { type LapseVideo, lapseId, loadLapse } from "@/components/review/lapse"
import { clamp, play, SPEEDS, STEP_SECONDS, span } from "@/components/review/lapsePlayer"
import { useMediaSrc } from "@/components/review/runtime"
import { Icon, SafeLink } from "@/components/review/ui"
import { useLapseControls } from "@/components/review/useLapseControls"
import { useLapseElement } from "@/components/review/useLapseElement"
import { formatClock } from "@/lib/time"

/**
 * A Lapse timelapse played in place – Fabricate's `TimelapsePlayer`, with the same controls, keys and real-time readout.
 *
 * A timelapse compresses hours into minutes, so the scrubber and the clock also say how far into the real sitting a frame is ("1h 20m in, of 2h"), which is what a reviewer checking a claimed hour actually wants to know.
 */
export function TimelapsePlayer({
	defaultOpen,
	playable,
	url,
}: {
	defaultOpen?: boolean
	playable?: boolean
	url: string
}) {
	const canPlay = Boolean(playable) && lapseId(url) !== null
	const mediaSrc = useMediaSrc()
	const [open, setOpen] = useState(Boolean(defaultOpen) && canPlay)
	const [enlarged, setEnlarged] = useState(false)
	const [video, setVideo] = useState<LapseVideo | null>(null)
	const [status, setStatus] = useState<"idle" | "loading" | "failed">(open ? "loading" : "idle")
	const [height, setHeight] = useState<number>()
	const slot = useRef<HTMLDivElement>(null)
	const player = useRef<HTMLDivElement>(null)
	const media = useRef<HTMLDivElement>(null)
	const tracked = video?.tracked ?? 0

	useEffect(() => {
		if (!canPlay) return
		let live = true
		void (async () => {
			try {
				const loaded = await loadLapse(url, mediaSrc)
				if (live) setVideo(loaded)
			} catch {
				if (live) setStatus("failed")
			}
		})()
		return () => {
			live = false
		}
	}, [canPlay, mediaSrc, url])

	useEffect(() => {
		if (!enlarged) return
		const onKey = (e: globalThis.KeyboardEvent): void => {
			if (e.key === "Escape") setEnlarged(false)
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [enlarged])

	const { buffered, duration, elRef, ended, playing, rate, setTime, time, waiting } = useLapseElement({
		media,
		open,
		video,
	})
	const { fullscreen, idle, onKeyDown, seek, setIdle, setSpeed, togglePlay, wake } = useLapseControls({
		duration,
		elRef,
		player,
		rate,
		setTime,
		time,
	})
	const realAt = (t: number): number => (duration > 0 ? (t / duration) * tracked : 0)

	async function load(): Promise<void> {
		setStatus("loading")
		try {
			setVideo(await loadLapse(url, mediaSrc))
			setStatus("idle")
		} catch {
			setStatus("failed")
		}
	}

	function toggle(): void {
		setOpen(!open)
		setEnlarged(false)
		if (!open && !video && status !== "loading") void load()
	}

	function enlarge(): void {
		setHeight(slot.current?.offsetHeight)
		setEnlarged(true)
	}

	return (
		<div className="lapse">
			<p className="field__hint lapse__link">
				Timelapse: <SafeLink href={url} />
				{tracked > 0 ? (
					<span className="lapse__tracked">
						<Icon name="clock" />
						<b>{formatDuration(tracked)}</b> tracked
					</span>
				) : null}
				{canPlay ? (
					<button
						aria-expanded={open}
						aria-label={open ? "Hide timelapse" : "Play timelapse here"}
						className="lapse__toggle"
						onClick={toggle}
						title={open ? "Hide timelapse" : "Play timelapse here"}
						type="button"
					>
						<Icon name={open ? "chevron-up" : "chevron-down"} />
					</button>
				) : null}
			</p>
			{open ? (
				<div className="lapse__slot" ref={slot} style={enlarged ? { height } : undefined}>
					{status === "loading" && !video ? <p className="field__hint">Loading timelapse…</p> : null}
					{status === "failed" ? (
						<p className="field__hint">
							Couldn&rsquo;t load this timelapse here. It may still be processing, so open the link instead.
						</p>
					) : null}
					{video ? (
						<>
							{enlarged ? (
								<button
									aria-label="Shrink the timelapse"
									className="lapse__dim"
									onClick={() => setEnlarged(false)}
									type="button"
								/>
							) : null}
							<div className={enlarged ? "lapse__frame is-enlarged" : "lapse__frame"}>
								{/* biome-ignore lint/a11y/useSemanticElements: a media player, not a set of form controls, so not a <fieldset> */}
								<div
									aria-label="Timelapse player"
									className={playing && idle ? "lapse-player is-idle" : "lapse-player"}
									onKeyDown={onKeyDown}
									onPointerDown={wake}
									onPointerLeave={() => {
										if (playing) setIdle(true)
									}}
									onPointerMove={wake}
									ref={player}
									role="group"
									// biome-ignore lint/a11y/noNoninteractiveTabindex: the player takes focus so its keyboard shortcuts work, as Fabricate's does
									tabIndex={0}
								>
									{/* The video surface: clicking it plays or pauses, as on any player. Its keyboard path is the player's own keys (space, k) and the play button below. */}
									{/* oxlint-disable jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
									{/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
									{/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
									<div onClick={togglePlay} onDoubleClick={fullscreen} ref={media} />
									{/* oxlint-enable jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
									{waiting ? <span className="lapse-player__wait">Buffering…</span> : null}
									{!playing && !waiting ? (
										<button
											aria-label={ended ? "Replay" : "Play"}
											className="lapse-player__big"
											onClick={togglePlay}
											type="button"
										>
											<Icon name={ended ? "replay" : "play"} />
										</button>
									) : null}
									<div className="lapse-player__controls">
										<Scrubber
											buffered={buffered}
											duration={duration}
											onScrub={ratio => seek(ratio * duration)}
											onScrubEnd={resume => {
												if (resume && elRef.current) play(elRef.current)
											}}
											onScrubStart={() => {
												const el = elRef.current
												const resume = el !== null && !el.paused
												el?.pause()
												return resume
											}}
											time={time}
											tracked={tracked}
										/>
										<div className="lapse-player__row">
											<button
												aria-label={playing ? "Pause (k)" : "Play (k)"}
												className="lapse-player__btn"
												onClick={togglePlay}
												title={playing ? "Pause (k)" : "Play (k)"}
												type="button"
											>
												<Icon name={playing ? "pause" : "play"} />
											</button>
											<button
												aria-label={`Back ${STEP_SECONDS} seconds`}
												className="lapse-player__btn"
												onClick={() => seek(time - STEP_SECONDS)}
												title={`Back ${STEP_SECONDS}s (←)`}
												type="button"
											>
												<Icon name="backward" />
											</button>
											<button
												aria-label={`Forward ${STEP_SECONDS} seconds`}
												className="lapse-player__btn"
												onClick={() => seek(time + STEP_SECONDS)}
												title={`Forward ${STEP_SECONDS}s (→)`}
												type="button"
											>
												<Icon name="forward" />
											</button>
											<span className="lapse-player__time">
												{formatClock(time)}
												<span className="lapse-player__dim"> / {formatClock(duration)}</span>
											</span>
											{tracked > 0 ? (
												<span className="lapse-player__real">
													{span(realAt(time))} in
													<span className="lapse-player__dim"> of {formatDuration(tracked)}</span>
												</span>
											) : null}
											<span className="lapse-player__spacer" />
											<button
												aria-label={`Playback speed ${rate}×, change`}
												className="lapse-player__btn lapse-player__speed"
												onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length])}
												title="Playback speed (< and >)"
												type="button"
											>
												{rate}×
											</button>
											<button
												aria-label={enlarged ? "Shrink" : "Enlarge"}
												className="lapse-player__btn"
												onClick={() => (enlarged ? setEnlarged(false) : enlarge())}
												title={enlarged ? "Shrink" : "Enlarge"}
												type="button"
											>
												<Icon name={enlarged ? "shrink" : "expand"} />
											</button>
											<button
												aria-label="Full screen"
												className="lapse-player__btn"
												onClick={fullscreen}
												title="Full screen (f)"
												type="button"
											>
												<Icon name="fullscreen" />
											</button>
										</div>
									</div>
								</div>
							</div>
						</>
					) : null}
				</div>
			) : null}
		</div>
	)
}

function Scrubber({
	buffered,
	duration,
	onScrub,
	onScrubEnd,
	onScrubStart,
	time,
	tracked,
}: {
	buffered: number
	duration: number
	onScrub(ratio: number): void
	onScrubEnd(resume: boolean): void
	onScrubStart(): boolean
	time: number
	tracked: number
}) {
	const track = useRef<HTMLDivElement>(null)
	const resume = useRef(false)
	const [hover, setHover] = useState<number | null>(null)
	const [dragging, setDragging] = useState(false)
	const played = duration > 0 ? clamp(time / duration, 0, 1) : 0
	const loaded = duration > 0 ? clamp(buffered / duration, 0, 1) : 0

	function ratioAt(x: number): number {
		const rect = track.current?.getBoundingClientRect()
		return rect && rect.width > 0 ? clamp((x - rect.left) / rect.width, 0, 1) : 0
	}

	function end(): void {
		setDragging(false)
		onScrubEnd(resume.current)
	}

	return (
		<div
			aria-label="Seek"
			aria-valuemax={Math.round(duration)}
			aria-valuemin={0}
			aria-valuenow={Math.round(time)}
			aria-valuetext={tracked > 0 ? `${formatClock(time)}, ${span((played || 0) * tracked)} in` : formatClock(time)}
			className={dragging || hover !== null ? "lapse-scrub is-active" : "lapse-scrub"}
			onLostPointerCapture={() => {
				if (dragging) end()
			}}
			onPointerDown={e => {
				if (e.button !== 0 || duration <= 0) return
				e.preventDefault()
				e.currentTarget.setPointerCapture(e.pointerId)
				setDragging(true)
				setHover(ratioAt(e.clientX))
				resume.current = onScrubStart()
				onScrub(ratioAt(e.clientX))
			}}
			onPointerLeave={() => {
				if (!dragging) setHover(null)
			}}
			onPointerMove={e => {
				const ratio = ratioAt(e.clientX)
				setHover(ratio)
				if (dragging) onScrub(ratio)
			}}
			onPointerUp={e => {
				if (!dragging) return
				e.currentTarget.releasePointerCapture(e.pointerId)
				end()
				if (e.pointerType !== "mouse") setHover(null)
			}}
			role="slider"
			tabIndex={-1}
		>
			<div className="lapse-scrub__track" ref={track}>
				<div className="lapse-scrub__buffered" style={{ width: `${loaded * 100}%` }} />
				<div className="lapse-scrub__played" style={{ width: `${played * 100}%` }} />
				<div className="lapse-scrub__head" style={{ left: `${played * 100}%` }} />
			</div>
			{hover !== null && duration > 0 ? (
				<div className="lapse-scrub__tip" style={{ left: `${clamp(hover, 0.06, 0.94) * 100}%` }}>
					<span className="lapse-scrub__clock">{formatClock(hover * duration)}</span>
					{tracked > 0 ? <span>{span(hover * tracked)} in</span> : null}
				</div>
			) : null}
		</div>
	)
}
