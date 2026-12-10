"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { Gato } from "@/components/platform/art"
import { IconComment, IconEye, IconFilm, IconHeart, IconPlay } from "@/components/platform/icons"
import { ReportButton } from "@/components/platform/report/ReportButton"
import { cx } from "@/lib/cx"
import type { FeedItem } from "@/lib/feed"
import { prefersStill } from "@/lib/reduced-motion"
import { rpc } from "@/lib/rpc/client"
import { useStore } from "@/lib/store"
import { compact } from "./format"

/**
 * How much of a card has to be on screen for it to be the current reel. With every card at least the height of its column, two can never both clear this, so "current" is always one card or none.
 */
const CURRENT = 0.6

/**
 * The one reel allowed to be making noise, across every feed on the page. Every way into playback goes through `start`, which silences this one first, so scrolling on, pressing play on another card, or the rail and the full page both being mounted can never leave two soundtracks talking over each other.
 */
let playingNow: HTMLVideoElement | null = null

function start(el: HTMLVideoElement) {
	claim(el)
	// Autoplay with sound is the browser's call, not ours: without a click on the page first it is refused, and the card simply keeps its play button.
	return el.play().catch(() => undefined)
}

/** Make `el` the one reel allowed to play, silencing whichever was. */
function claim(el: HTMLVideoElement) {
	if (playingNow && playingNow !== el) playingNow.pause()
	playingNow = el
}

/**
 * Play `el` as the only reel making noise, for players with their own controls (the full-page stage). Resolves to whether it is playing – false when the browser refused, which is the caller's cue to retry muted.
 */
export async function playExclusive(el: HTMLVideoElement): Promise<boolean> {
	claim(el)
	try {
		await el.play()
		return true
	} catch {
		return false
	}
}

/** For a video that started some other way – the element's own play event. */
export function notePlaying(el: HTMLVideoElement) {
	claim(el)
}

export function noteStopped(el: HTMLVideoElement) {
	if (playingNow === el) playingNow = null
}

/** Silence whichever reel is playing, for a feed that is being put away. */
export function pauseReels() {
	playingNow?.pause()
}

/**
 * Like or unlike a reel: optimistic, then corrected. The count the server returns is the truth, because someone else may have liked it meanwhile.
 *
 * Explicit state, not a toggle: the input says which state you want, so a repeated call cannot double-count – the old REST route was a PUT for the same reason, and sending POST to it got a silent 405 that left the optimistic count standing until the next refresh.
 */
/** Likes in flight, by reel: a second tap while one is out is dropped, not queued – the two explicit-set calls would race and the slower could win in the UI whatever the server settled. */
const likesInFlight = new Set<string>()

export function sendLike(reel: FeedItem, next: boolean, onPatch?: (id: string, patch: Partial<FeedItem>) => void) {
	if (reel.likedByMe === next || likesInFlight.has(reel.id)) return
	likesInFlight.add(reel.id)
	onPatch?.(reel.id, { likeCount: reel.likeCount + (next ? 1 : -1), likedByMe: next })
	void (async () => {
		try {
			const payload = await rpc.feed.setLike({ id: reel.id, liked: next })
			// Both halves from the server: its count is the truth, and its `likedByMe` is the state it settled on.
			onPatch?.(reel.id, { likeCount: payload.likeCount, likedByMe: payload.likedByMe })
		} catch {
			// Refused, or never arrived: put it back as it was. Safe under the in-flight guard – nothing newer
			// from this client can have overwritten the optimistic values it restores.
			onPatch?.(reel.id, { likeCount: reel.likeCount, likedByMe: reel.likedByMe })
		} finally {
			likesInFlight.delete(reel.id)
		}
	})()
}

/**
 * The reel that has just taken the frame says so: its author, caption and counts rise into place a beat behind the video, the way a feed hands over from one clip to the next. Played by the Web Animations API rather than a class, because it has to restart on every arrival and a card scrolled back to is arriving again. It only ever animates FROM hidden: the resting state is fully visible, so a browser that never runs it shows everything.
 */
const ARRIVE: Keyframe[] = [
	{ opacity: 0, transform: "translateY(12px)" },
	{ opacity: 1, transform: "none" },
]
const ARRIVE_TIMING: KeyframeAnimationOptions = {
	delay: 90,
	duration: 420,
	easing: "cubic-bezier(0.16, 1, 0.3, 1)",
	fill: "backwards",
}

/**
 * One reel. The rail stacks these in a snap column, the Doomscroller page lays them out as a wall – the sizing comes in through `className` so the artwork, the counts and the gradient read identically in both.
 *
 * Only the current reel plays. A card pauses the moment it scrolls out of the current slot, and with `autoplay` the card that takes the slot starts on its own – one video at a time, never a column of them burning a phone's battery and a hotel's wifi. Anyone who has asked for less motion gets the pausing but not the starting.
 */
export function ReelCard({
	reel,
	className,
	onPatch,
	autoplay = false,
	onPlayPress,
	onComments,
}: {
	reel: FeedItem
	className?: string
	/** Apply a change to this row after the server has taken it. */
	onPatch?(id: string, next: Partial<FeedItem>): void
	/** Start playing when this card becomes the current reel. */
	autoplay?: boolean
	/** The reader pressed play themselves. */
	onPlayPress?(): void
	/**
	 * The reader asked for this reel's comments. When given, the comment button calls back instead of deep-linking to the Doomscroller, so a host (like a profile) can show the conversation in place.
	 */
	onComments?(reel: FeedItem): void
}) {
	const { viewer } = useStore()
	const card = useRef<HTMLElement>(null)
	const video = useRef<HTMLVideoElement>(null)
	const meta = useRef<HTMLDivElement>(null)
	const [playing, setPlaying] = useState(false)
	const counted = useRef(false)
	// Whether this card holds the current slot. Playback is only ever changed as a card enters or leaves it, never while it stays there – so a reel the reader paused stays paused until they scroll away and back.
	const current = useRef(false)
	// Read by the observer at the moment a card arrives, so a feed switching autoplay on does not tear the observer down (and pause the video) to do it.
	const wantsAutoplay = useRef(autoplay)

	const announcement = reel.pinned || reel.kind === "ANNOUNCEMENT"

	useEffect(() => {
		wantsAutoplay.current = autoplay
	}, [autoplay])

	// Rooted on the viewport rather than the feed's own scroller: the rail is closed by collapsing and clipping the panels AROUND that scroller, which an observer rooted inside it never sees. Measured against the viewport, a closing rail, a rail hidden at narrow widths and a reel scrolled past all read the same way – the card is no longer on screen, so it stops.
	useEffect(() => {
		const box = card.current
		const el = video.current
		if (!box || !el) return
		const io = new IntersectionObserver(
			([entry]) => {
				const now = Boolean(entry?.isIntersecting) && (entry?.intersectionRatio ?? 0) >= CURRENT
				if (now === current.current) return
				current.current = now
				if (!now) {
					el.pause()
					return
				}
				// Only in a feed being watched. The rail sits idle beside every page, and replaying an arrival on each navigation would be motion for its own sake.
				if (!wantsAutoplay.current || prefersStill()) return
				meta.current?.animate?.(ARRIVE, ARRIVE_TIMING)
				void start(el)
			},
			{ threshold: CURRENT },
		)
		io.observe(box)
		return () => {
			io.disconnect()
			current.current = false
			el.pause()
		}
		// oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new clip has to be observed again; the body does not read the URL
	}, [reel.videoUrl])

	function toggle() {
		const el = video.current
		if (!reel.videoUrl || !el) return
		if (!el.paused) {
			el.pause()
			return
		}
		onPlayPress?.()
		void start(el)
	}

	// A view is a second of actual playback, not a press or an autoplay that a quick flick scrolled straight past. It is counted once per card, and the server counts it once per person by unique row – so neither a replay nor a retried request can inflate it.
	function countView() {
		const el = video.current
		if (counted.current || !el) return
		let watched = 0
		for (let i = 0; i < el.played.length; i++) watched += el.played.end(i) - el.played.start(i)
		if (watched < 1) return
		counted.current = true
		void (async () => {
			try {
				await rpc.feed.recordView({ id: reel.id })
			} catch {
				// A view that did not land counts nothing; the next play tries again.
			}
		})()
	}

	function like() {
		sendLike(reel, !reel.likedByMe, onPatch)
	}

	return (
		<article className={cx("relative w-full overflow-hidden rounded-xl", className)} ref={card}>
			{/* Nothing generates thumbnails yet, so most reels have no poster, and with `preload="none"` that left a blank box with a play button on it. Without a poster the card fetches only the metadata and asks for the frame at 0.1s – the clip's own first frame, for a few kilobytes, rather than the whole video for every card in the feed. */}
			{reel.videoUrl ? (
				// biome-ignore lint/a11y/useMediaCaption: a participant upload, and there is no caption file to point a track at. An empty track is announced as an empty caption, which is worse than none.
				<video
					className="absolute inset-0 size-full bg-navy object-cover"
					loop
					onPause={e => {
						noteStopped(e.currentTarget)
						setPlaying(false)
					}}
					// The element is the truth about whether it is playing: it can be paused by the observer, by another card starting, or by the browser refusing autoplay, none of which pass through the button.
					onPlay={e => {
						notePlaying(e.currentTarget)
						setPlaying(true)
					}}
					onTimeUpdate={countView}
					playsInline
					poster={reel.thumbnailUrl ?? undefined}
					preload={reel.thumbnailUrl ? "none" : "metadata"}
					ref={video}
					src={reel.thumbnailUrl ? reel.videoUrl : `${reel.videoUrl}#t=0.1`}
				/>
			) : (
				// No URL is a deployment without a public bucket URL, not a reel without a video. Saying so beats standing an illustration in for somebody's footage.
				<div className="absolute inset-0 grid place-items-center bg-navy px-6 text-center">
					<p className="flex flex-col items-center gap-2 text-[0.8rem] leading-snug text-white/80">
						<IconFilm className="text-2xl text-white" />
						This video is not available right now.
					</p>
				</div>
			)}

			{announcement ? (
				<span className="label absolute top-3 left-3 z-10 flex items-center gap-1.5 rounded-2xl bg-coral px-2.5 py-1 text-white">
					<Gato className="h-auto w-4" sizes="28px" />
					From HQ
				</span>
			) : (
				<span className="label absolute top-3 left-3 z-10 max-w-[calc(100%-1.5rem)] rounded-2xl bg-black/45 px-2.5 py-1 leading-[1.2] text-white backdrop-blur-sm">
					{reel.project?.title || reel.project?.theme || "Half Life"}
				</span>
			)}

			<button
				aria-label={
					reel.videoUrl
						? `${playing ? "Pause" : "Play"} reel by ${reel.author.name ?? "a maker"}`
						: "This reel is still processing"
				}
				className={cx(
					"absolute inset-0 z-10 grid place-items-center text-white/85 transition-transform duration-200",
					reel.videoUrl && "hover:scale-105",
					playing && "opacity-0 focus-visible:opacity-100",
				)}
				disabled={!reel.videoUrl}
				onClick={toggle}
				type="button"
			>
				{!playing && (
					<span className="grid size-14 place-items-center rounded-full bg-black/35 backdrop-blur-sm">
						<IconPlay className="ml-1 text-2xl" />
					</span>
				)}
			</button>

			<div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-3.5 pt-10 pb-3.5">
				<div className="flex items-end gap-3" ref={meta}>
					<div className="min-w-0 flex-1">
						<Link
							className="block truncate text-[0.86rem] leading-tight font-extrabold text-white [text-shadow:0_1px_3px_rgba(0,0,0,.6)] transition-colors hover:text-sky-pale hover:underline hover:decoration-dashed hover:underline-offset-4"
							href={`/u/${reel.author.id}`}
						>
							{reel.author.name ?? "A maker"}
						</Link>
						<p className="mt-1 line-clamp-3 text-[0.78rem] leading-snug text-white/85">{reel.caption}</p>
					</div>
					<div className="flex shrink-0 flex-col items-center gap-2.5 pb-0.5">
						<button
							aria-label={reel.likedByMe ? "Unlike" : "Like"}
							aria-pressed={reel.likedByMe}
							className="flex flex-col items-center gap-0.5 text-white transition-transform duration-150 hover:scale-110 active:scale-95"
							onClick={like}
							type="button"
						>
							<IconHeart
								className={cx("text-[1.35rem]", reel.likedByMe && "text-coral")}
								fill={reel.likedByMe ? "currentColor" : "none"}
							/>
							<span className="hand text-[0.72rem] font-semibold tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,.6)]">
								{compact(reel.likeCount)}
							</span>
						</button>
						{onComments ? (
							<button
								aria-label={`Comments (${reel.commentCount})`}
								className="flex flex-col items-center gap-0.5 text-white transition-transform duration-150 hover:scale-110 active:scale-95"
								onClick={() => onComments(reel)}
								type="button"
							>
								<IconComment className="text-[1.3rem]" />
								<span className="hand text-[0.72rem] font-semibold tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,.6)]">
									{compact(reel.commentCount)}
								</span>
							</button>
						) : (
							<Link
								aria-label={`Comments (${reel.commentCount})`}
								className="flex flex-col items-center gap-0.5 text-white transition-transform duration-150 hover:scale-110 active:scale-95"
								href={`/doomscroller?reel=${reel.id}&comments=1`}
								// Every card carries a different deep link, so the rail's dozen would each prefetch their own page; a press is a deliberate one-off, not something to speculate on.
								prefetch={false}
							>
								<IconComment className="text-[1.3rem]" />
								<span className="hand text-[0.72rem] font-semibold tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,.6)]">
									{compact(reel.commentCount)}
								</span>
							</Link>
						)}
						<span className="flex flex-col items-center gap-0.5 text-white">
							<IconEye className="text-[1.3rem]" />
							<span className="hand text-[0.72rem] font-semibold tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,.6)]">
								{compact(reel.viewCount)}
							</span>
						</span>
						{/* No button on your own reel: the route rejects self-reports, so showing one would only ever end in an error. */}
						{reel.author.id !== viewer.id && (
							<ReportButton
								context={reel.caption || undefined}
								target={{ id: reel.id, type: "REEL" }}
								title="Report this reel"
								tone="inverse"
							/>
						)}
					</div>
				</div>
			</div>
		</article>
	)
}
