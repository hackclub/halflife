"use client"

import { IconCheck, IconClock, IconFilm, IconLock, IconPencil, IconPlay, IconUpload } from "@/components/platform/icons"
import { isBeat } from "@/components/platform/path/trail-layout"
import { cx } from "@/lib/cx"
import { fmtHours } from "@/lib/numbers"
import { useStore, useStoreUi } from "@/lib/store"
import type { Checkpoint } from "@/lib/types"

const KIND_ICON = {
	demo: IconPlay,
	journal: IconClock,
	onboarding: IconPlay,
	project: IconPencil,
	reel: IconFilm,
	submit: IconUpload,
} as const

/**
 * Checkpoints that bring something into existence rather than record it. Going through onboarding or the project form a second time would mint a second project for a week that already has one, and every lookup in the app finds a week's project with `.find` – so the duplicate would not replace the first, it would sit behind it, unreachable and counting for nothing.
 */
const ONE_TIME = new Set<Checkpoint["kind"]>(["onboarding", "project"])

function nodeTone(kind: Checkpoint["kind"], done: boolean, unlocked: boolean, passed: boolean, held: boolean) {
	// Held behind a deleted reel: greyed like a passed node, done or not, so the one owed reel is the only colour left on the map.
	if (passed || held) return "puck-passed"
	if (!unlocked) return "puck-locked"
	// The onboarding puck keeps its gold once it is finished. It is the landmark for where the trail started; the check is what says it is done.
	if (kind === "onboarding") return "puck-gold"
	if (done) return "puck-done"
	if (kind === "submit" || kind === "demo") return "puck-gate"
	return ""
}

/**
 * The bubble a node speaks in: hung above the puck like the "Start here" callout, with the little arrow
 * back down into it. All three tips share the shell; only the dressing and the words differ.
 */
function TipBubble({
	arrowClassName,
	callout = false,
	children,
	innerClassName,
	outerClassName,
	sketchColor,
}: {
	arrowClassName: string
	/** The current node's callout, which the scroll-into-view effect looks up by this attribute. */
	callout?: boolean
	children: React.ReactNode
	innerClassName: string
	outerClassName: string
	sketchColor: string
}) {
	return (
		<div
			className={cx("pointer-events-none absolute bottom-[calc(100%_+_10px)] z-20 w-max", outerClassName)}
			data-callout={callout ? "" : undefined}
		>
			<div
				className={cx("sketch rounded-2xl", innerClassName)}
				style={{
					"--sk-color": sketchColor,
					"--sk-radius": "14px",
				}}
			>
				{children}
				<span
					aria-hidden="true"
					className={cx(
						"absolute top-full left-1/2 -ml-2 size-0 border-x-8 border-t-[9px] border-x-transparent",
						arrowClassName,
					)}
				/>
			</div>
		</div>
	)
}

/** The "Start here" (or "Redo") callout over the current checkpoint. */
function CurrentCallout({
	clickable,
	done,
	gold,
	title,
}: {
	clickable: boolean
	done: boolean
	gold: boolean
	title: string
}) {
	return (
		<TipBubble
			arrowClassName={gold ? "border-t-gold" : "border-t-navy"}
			callout
			innerClassName={cx(
				"relative px-3.5 py-2 text-center",
				// Only while the node is actually pressable: a callout that bobs on a button that does nothing is the trail telling a lie.
				clickable && "motion-safe:animate-[hl-bob_2.4s_ease-in-out_infinite]",
				gold ? "bg-gold text-navy" : "bg-navy text-white",
			)}
			outerClassName="max-w-[min(11rem,38vw)]"
			sketchColor={gold ? "var(--color-gold-deep)" : "var(--color-navy)"}
		>
			<p className="label whitespace-nowrap">{done ? "Redo" : "Start here"}</p>
			<p className="mt-0.5 text-[0.74rem] leading-tight font-semibold opacity-85">{title}</p>
		</TipBubble>
	)
}

/**
 * Why this one is shut. It hangs where the "Start here" callout hangs, in sand rather than navy – the trail
 * already uses that shape to speak about a node, and a locked node is the other half of the same sentence.
 * The two never appear together: a locked checkpoint is never the current one.
 */
function LockedTip({ blurb, locked, passed }: { blurb: string; locked: string; passed: boolean }) {
	return (
		<TipBubble
			arrowClassName="border-t-sand"
			innerClassName="bg-sand px-3.5 py-2.5 text-left"
			outerClassName="max-w-[min(13rem,42vw)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
			sketchColor="var(--color-sand-deep)"
		>
			{passed ? (
				<p className="text-[0.78rem] leading-snug font-semibold whitespace-nowrap text-navy">{locked}</p>
			) : (
				<>
					<p className="text-[0.74rem] leading-snug font-semibold text-navy">{blurb}</p>
					<p className="hand mt-1.5 flex items-start gap-1.5 text-[0.72rem] leading-snug text-navy-soft">
						<IconLock className="mt-px shrink-0 text-[0.8rem]" />
						{locked}
					</p>
				</>
			)}
		</TipBubble>
	)
}

/** The same bubble in the done colours: mint and teal, a check where the lock would be. A finished entry adds what clicking it does now. */
function DoneTip({ doneNote }: { doneNote: string | null }) {
	return (
		<TipBubble
			arrowClassName="border-t-mint"
			innerClassName="bg-mint px-3.5 py-2.5 text-left"
			outerClassName="max-w-[min(13rem,42vw)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
			sketchColor="var(--color-teal-deep)"
		>
			<p className="flex items-start gap-1.5 text-[0.74rem] leading-snug font-semibold text-navy">
				<IconCheck className="mt-px shrink-0 text-[0.8rem] text-teal-ink" strokeWidth={3} />
				You&apos;ve already completed this checkpoint!
			</p>
			{doneNote && <p className="hand mt-1 pl-5 text-[0.72rem] leading-snug text-navy-soft">{doneNote}</p>}
		</TipBubble>
	)
}

export function CheckpointNode({
	checkpoint,
	top,
	left,
	isCurrent,
	choice = false,
}: {
	checkpoint: Checkpoint
	top: string
	left: string
	isCurrent: boolean
	/** One half of a fork: both arms are live, and neither is the recommendation. */
	choice?: boolean
}) {
	const { stateOf, isUnlocked, isPassed, isHeld, lockReason, weekSubmitted, phaseStatusOf, viewer, bypassCheckpoint } =
		useStore()
	const { setOpenCheckpoint, phase } = useStoreUi()
	const st = stateOf(checkpoint.id)
	const unlocked = isUnlocked(checkpoint.id)
	// Its week ran out of time. Done or not, it is the record now: no redo, no more entries, and the tooltip says only that.
	const passed = isPassed(checkpoint.id)
	const held = isHeld(checkpoint.id)
	// Done and not for doing again. It keeps its finished colours rather than taking the locked ones: this is a thing achieved, not a thing withheld. A finished entry opens for editing – until its week is handed in, when the entries are what the review reads and they stop changing.
	const final = st.done && checkpoint.kind === "journal" && weekSubmitted(checkpoint.weekId)
	// A handed-in week's Submit opens to unsubmit it while it waits for review, and to submit it again once it is sent back. Decided, there is nothing left to do from it, so it stops opening.
	const handIn = checkpoint.kind === "submit" || checkpoint.kind === "demo"
	const reviewStatus = handIn && st.done ? phaseStatusOf(checkpoint.weekId) : null
	const decided = reviewStatus === "approved" || reviewStatus === "rejected"
	// Admins can walk a finished project form again. It fills in the week's existing row rather than making a second one, since `ensureProject` hands back the project the week already has.
	const redoable = st.done && checkpoint.kind === "project" && viewer.isAdmin
	const settled = (st.done && ONE_TIME.has(checkpoint.kind) && !redoable) || final || decided
	const doneNote = redoable
		? "click to redo it."
		: checkpoint.kind === "reel"
			? "click to post another reel."
			: checkpoint.kind === "journal"
				? final
					? "this week is submitted, so the entry is final."
					: "click to edit your entry."
				: reviewStatus === "in_review"
					? "waiting for review. click to unsubmit it."
					: reviewStatus === "update_requested"
						? "sent back for changes. click to submit it again."
						: reviewStatus === "approved"
							? "approved, so this week is done."
							: reviewStatus === "rejected"
								? "this week has been reviewed."
								: null
	const locked = unlocked ? null : lockReason(checkpoint.id)
	// The puck's own disabled rule: what the button below actually refuses. The attention animation is meant to say "press here", so it is only honest while pressing would do something – a node that has passed but still opens keeps it, a settled one does not.
	const clickable = unlocked && !settled
	// Finished and still reachable: hovering says so, and says what a click does now – edit the entry, or post another reel.
	const doneTip = st.done && unlocked && !passed
	const Icon = held ? IconLock : st.done ? IconCheck : unlocked ? KIND_ICON[checkpoint.kind] : IconLock
	// Gold stays gold after completion, so the icon on it has to stay navy.
	const gold = checkpoint.kind === "onboarding"

	const status = held ? "Locked" : st.done ? "Completed" : unlocked ? "Available" : "Locked"

	return (
		<div
			// No z-index: the week banner is a sticky header and has to win. Nodes paint in DOM order, which already puts each callout over the node above it, and --lead keeps the first one clear of the banner.
			className={cx(
				"group absolute flex flex-col items-center",
				isBeat(checkpoint) ? "w-[var(--node-sm)]" : "w-[var(--node)]",
			)}
			data-cp={checkpoint.id}
			style={{ left, top, transform: "translateX(-50%)" }}
		>
			{isCurrent && !choice && phase !== "aim" && (
				<CurrentCallout clickable={clickable} done={st.done} gold={gold} title={checkpoint.title} />
			)}

			{locked && <LockedTip blurb={checkpoint.blurb} locked={locked} passed={passed} />}

			{doneTip && <DoneTip doneNote={doneNote} />}

			<button
				aria-label={
					locked
						? `${checkpoint.title}: ${status}. ${locked}`
						: doneTip && doneNote
							? `${checkpoint.title}: ${status}. ${doneNote.charAt(0).toUpperCase()}${doneNote.slice(1)}`
							: `${checkpoint.title}: ${status}`
				}
				className={cx(
					"puck",
					nodeTone(checkpoint.kind, st.done, unlocked, passed, held),
					// The puck's own disabled rule reads as refusal. A finished checkpoint is not refusing anything.
					settled && "cursor-default",
					// The next step taps itself, so the trail shows where to press – but only while pressing would work.
					(isCurrent || choice) && clickable && "puck-next",
				)}
				data-tour={checkpoint.kind === "onboarding" ? "first-checkpoint" : undefined}
				disabled={!unlocked || settled}
				onClick={() => setOpenCheckpoint(checkpoint.id)}
				type="button"
			>
				<span className="puck-face">
					<Icon
						className={cx(
							isBeat(checkpoint) ? "text-[clamp(0.95rem,2.8vw,1.25rem)]" : "text-[clamp(1.5rem,4.4vw,2rem)]",
							// A passed glyph was white on teal-grey (1.77:1) and a padlock sand-deep on sand (1.62): both under the 3:1 an icon that carries meaning needs.
							passed || held ? "text-navy-soft" : unlocked ? (gold ? "text-navy" : "text-white") : "text-sand-ink",
						)}
						strokeWidth={st.done ? 3 : 2}
					/>
				</span>
			</button>

			<p
				className={cx(
					"hand mt-2 text-center leading-tight",
					isBeat(checkpoint) ? "text-[0.64rem]" : "text-[0.72rem]",
					unlocked ? "text-navy" : "text-navy-soft/70",
				)}
			>
				{checkpoint.title}
			</p>
			{/* Admins only: past this one lock, the rest of the trail untouched. Shown on hover or focus so a mostly locked trail is not a column of links, and always on touch, where there is no hover. */}
			{viewer.isAdmin && !unlocked && (
				<button
					className="hand text-[0.64rem] leading-tight text-navy-faint underline decoration-dashed underline-offset-2 opacity-0 transition-opacity group-hover:opacity-100 hover:text-navy focus-visible:opacity-100 pointer-coarse:opacity-100"
					onClick={() => {
						bypassCheckpoint(checkpoint.id)
						setOpenCheckpoint(checkpoint.id)
					}}
					type="button"
				>
					open anyway
				</button>
			)}
			{(unlocked || passed) && st.done && st.minutes > 0 && (
				<p className="hand text-[0.66rem] leading-tight text-navy-soft tabular-nums">{fmtHours(st.minutes / 60)}</p>
			)}
		</div>
	)
}
