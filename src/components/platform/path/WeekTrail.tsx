"use client"

import { Fragment } from "react"
import { CheckpointNode } from "@/components/platform/path/CheckpointNode"
import {
	FORK_AT,
	ghostAfter,
	groupCheckpoints,
	isBeat,
	offsetAt,
	offsetOf,
} from "@/components/platform/path/trail-layout"
import { useStore } from "@/lib/store"
import type { Checkpoint, Week } from "@/lib/types"

/**
 * One week's stretch of trail. Positions are walked rather than multiplied, because entries and milestones take different-sized strides – but the left-right swing still comes from the node's place in the line.
 *
 * A stride is sized by the node it leaves, never by the one it arrives at. That is the only version that cannot collide: what has to be cleared is the height of the node behind you – its puck, its label, and the hours under a finished entry – and a milestone is half as tall again as a beat. Sizing on arrival instead puts a beat's short stride under a milestone's tall label, and the label lands on the next puck.
 *
 * A week past its tier floor ends in a fork: two checkpoints on one row, pinned left and right instead of taking the swing. The fork is always the last row, which is what lets every row before it keep using its own index for the sine – the trail above a fork is laid out exactly as it was. Week 1 opens with the same treatment one row down from setup: the idea reel and the first devlog entry side by side, the reel optional and the entry the road onward.
 */
export function WeekTrail({ week, currentId, phase }: { week: Week; currentId: string | null; phase: number }) {
	const { stateOf, isPassed } = useStore()
	const done = (id: string) => stateOf(id).done
	// Group into rows: singles all the way down, each fork as one row of two – the opening idea/skip fork in week 1, the keep/submit fork at a week's end.
	const rows = groupCheckpoints(week)
	// The ghost rows from above, woven in where they were marked: each takes a beat's stride, like the entries whose growth it stands in for.
	const ghosts = ghostAfter(rows, done, isPassed)
	const lined: { row: Checkpoint[]; ghost: boolean }[] = []
	for (const [i, row] of rows.entries()) {
		lined.push({ ghost: false, row })
		if (ghosts.has(i)) lined.push({ ghost: true, row: [] })
	}

	const placed: { row: Checkpoint[]; ghost: boolean; full: number; beats: number; beat: boolean }[] = []
	let full = 0
	let beats = 0
	for (const [i, { row, ghost }] of lined.entries()) {
		if (i > 0)
			if (placed[i - 1]?.beat)
				// The stride belongs to the row we are stepping off, not this one.
				beats += 1
			else full += 1

		placed.push({ beat: ghost || row.every(isBeat), beats, full, ghost, row })
	}

	const leftOf = (i: number, j: number) =>
		(placed[i]?.row.length ?? 0) > 1 ? (FORK_AT[j] ?? FORK_AT[0]) : offsetAt(i, phase)

	const dots: React.ReactNode[] = []
	for (let i = 0; i < placed.length - 1; i += 1) {
		const here = placed[i]
		const next = placed[i + 1]
		if (!here || !next) continue
		const stride = here.beat ? "var(--step-sm)" : "var(--step)"
		const size = here.beat ? "var(--node-sm)" : "var(--node)"
		// Into a fork the run splits and each arm is drawn straight to its node; down the chain the dots keep sampling the sine, so the curve they have always traced is untouched. A ghost row is one slot wide, like the single node it stands between.
		const slots = next.row.length > 0 ? next.row : [undefined]
		for (const [j] of slots.entries())
			for (const f of [0.3, 0.5, 0.7])
				dots.push(
					<span
						aria-hidden="true"
						className="absolute size-[7px] rounded-full bg-line-strong/45 [transform:translate(-50%,_-50%)]"
						key={`${i}-${j}-${f}`}
						style={{
							left:
								next.row.length > 1
									? `${leftOf(i, 0) + ((FORK_AT[j] ?? FORK_AT[0]) - leftOf(i, 0)) * f}%`
									: `${offsetAt(i + f, phase)}%`,
							top: offsetOf(here.full, here.beats, ` + ${f} * ${stride} + ${size} / 2`),
						}}
					/>,
				)
	}

	return (
		<div className="relative" style={{ height: offsetOf(full, beats, " + var(--node) + 52px") }}>
			{dots}
			{placed.map(({ row, ghost, full: f, beats: b }, i) => (
				<Fragment key={ghost ? `ghost-${i}` : (row[0]?.id ?? i)}>
					{ghost ? (
						<GhostNode left={`${leftOf(i, 0)}%`} top={offsetOf(f, b)} />
					) : (
						<>
							{row.length > 1 && (
								<p
									aria-hidden="true"
									className="hand absolute text-[0.78rem] text-navy-faint left-[50%] [transform:translate(-50%,_-50%)]"
									style={{ top: offsetOf(f, b, " + var(--node) / 2") }}
								>
									or
								</p>
							)}
							{row.map((cp, j) => (
								<CheckpointNode
									checkpoint={cp}
									choice={row.length > 1}
									isCurrent={cp.id === currentId}
									key={cp.id}
									left={`${leftOf(i, j)}%`}
									top={offsetOf(f, b)}
								/>
							))}
						</>
					)}
				</Fragment>
			))}
		</div>
	)
}

/**
 * The ghost itself: a dashed, beat-sized placeholder where future entries land, with the growth it stands for written underneath. A plus would read as something to press – it is not pressable, so it gets an ellipsis, the mark for "to be continued".
 */
function GhostNode({ top, left }: { top: string; left: string }) {
	return (
		<div
			aria-label="More journal entries land here as you log them, and the trail grows"
			className="absolute flex w-[var(--node-sm)] flex-col items-center [transform:translateX(-50%)]"
			role="img"
			style={{ left, top }}
		>
			<span
				aria-hidden="true"
				className="grid aspect-square w-full place-items-center rounded-full border-[3px] border-dashed border-line-strong/60"
			>
				<span aria-hidden="true" className="hand text-[0.9rem] leading-none tracking-widest text-navy-faint">
					···
				</span>
			</span>
			{/* Wider than the dashed puck so the line reads across rather than stacking one word per row on a phone. */}
			<p
				aria-hidden="true"
				className="hand mt-2 w-max max-w-[7rem] text-center text-[0.64rem] leading-tight text-navy-faint"
			>
				the trail grows here
			</p>
		</div>
	)
}
