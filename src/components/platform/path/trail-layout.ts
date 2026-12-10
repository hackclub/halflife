import type { Checkpoint, Week } from "@/lib/types"

/** Horizontal swing of the trail, as a percentage of the column width. */
const AMP = 23
const CURVE = 1.02
/** Phase room (in rows) added between weeks, so consecutive trails keep the same meander flowing under their separating banner instead of restarting. */
export const WEEK_GAP = 0.25

/**
 * The swing one week takes. The wave is one continuous sine down the page: each week's `phase` is where the previous week's trail ended, plus WEEK_GAP.
 */
export const offsetAt = (i: number, phase: number) => Number((50 + AMP * Math.sin((phase + i) * CURVE)).toFixed(4))

/** A week's checkpoints grouped into rows: singles all the way down, each fork as one row of two – the opening idea/skip fork in week 1, the keep/submit fork at a week's end. */
export function groupCheckpoints(week: Week): Checkpoint[][] {
	const rows: Checkpoint[][] = []
	for (const cp of week.checkpoints) {
		const last = rows.at(-1)
		if (cp.branch && last?.[0]?.branch) last.push(cp)
		else rows.push([cp])
	}
	return rows
}

/** Rows a week's trail occupies, matching WeekTrail's fork grouping (a fork's arms share one row – the keep/submit fork at a week's end, and week 1's idea/skip fork at its start) – plus WeekTrail's ghost rows, so the wave below starts where the rendered trail actually ends. */
export const trailRows = (week: Week, done: (id: string) => boolean, passed: (id: string) => boolean): number => {
	const rows = groupCheckpoints(week)
	return rows.length + ghostAfter(rows, done, passed).size
}

/**
 * Where the trail can still grow: a row holding a live journal entry, followed by a reel nobody has earned yet. Every new entry lands between them – which is why the trail gets longer as devlogs are added – so a ghost row marks that stretch and the growth reads as the trail working, not shifting under you.
 *
 * Purely visual: it never enters week.checkpoints, so banner counts, unlocks and the current node never see it. Skipped on passed weeks, where nothing more can land, and never before an earned reel mid-chain, which is history rather than headroom.
 */
export function ghostAfter(
	rows: Checkpoint[][],
	done: (id: string) => boolean,
	passed: (id: string) => boolean,
): Set<number> {
	const at = new Set<number>()
	for (const [i, row] of rows.entries()) {
		const next = rows[i + 1]
		if (next?.length !== 1) continue
		const [reel] = next
		if (reel?.kind !== "reel" || done(reel.id) || passed(reel.id)) continue
		if (!row.some(c => c.kind === "journal" && !done(c.id))) continue
		at.add(i)
	}
	return at
}

/**
 * A journal entry is a smaller beat than a milestone, and a long week is mostly entries – so they get a smaller puck and a shorter stride. Big node, run of small ones, big node: the week reads as rhythm instead of as a queue.
 */
export const isBeat = (c: Checkpoint) => c.kind === "journal" && !c.branch

/** Where a node sits, counting the strides taken to reach it. */
export const offsetOf = (full: number, beats: number, extra = "") =>
	`calc(var(--lead) + var(--step) * ${full} + var(--step-sm) * ${beats}${extra})`

/** Where the two halves of a fork sit, as a percentage of the column. */
/** A fork has exactly two arms: keep working or wrap the week up at a week's end, the idea reel or the first devlog entry at the start of week 1. */
export const FORK_AT: [number, number] = [24, 76]
