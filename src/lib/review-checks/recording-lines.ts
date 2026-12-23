import { clockOf, lengthOf } from "@/lib/review-checks/approval"
import { SAMPLE_SECONDS } from "@/lib/review-checks/lapse-prompt"
import type { WatchResult, WatchSegment } from "@/lib/review-checks/results"

/** How a watched recording is told to the deflation draft. */

const STRETCH_LIMIT = 40
const DESIGN = new Set([
	"pcb_layout",
	"schematic",
	"cad",
	"firmware_code",
	"datasheets_docs",
	"parts_research",
	"readme_bom_journal",
])
const COUNTED = new Set([...DESIGN, "shopping_ordering", "half_life_site"])
const FAB_HOUSE = /jlc|pcbway|oshpark|gerber|pcba|\bcpl\b|fab quote|pcb quote|elecrow|nextpcb/i

const IDLE: WatchSegment = Object.freeze({
	activity: "idle_blank",
	detail: "screen unchanged for 5+ minutes",
	from_s: 0,
	this_project: "unclear",
	to_s: 0,
})

/** The recording cut into stretches of one activity each, with a screen that stood still for 5 minutes counted as idle whatever the watch said. */
function stretchesOf({ duration, segments, stillRuns }: WatchResult): WatchSegment[] {
	const seconds: (WatchSegment | undefined)[] = Array.from({ length: Math.round(duration) })
	const mark = (segment: WatchSegment, from: number, to: number): void => {
		for (let at = Math.max(from, 0); at < Math.min(to, seconds.length); at++) seconds[at] = segment
	}
	for (const segment of segments) mark(segment, segment.from_s, segment.to_s)
	for (const [from, to] of stillRuns) mark(IDLE, from, to)
	const stretches: WatchSegment[] = []
	let start = 0
	for (let at = 1; at <= seconds.length; at++) {
		if (at < seconds.length && seconds[at] === seconds[start]) continue
		const segment = seconds[start]
		if (segment) stretches.push({ ...segment, from_s: start, to_s: at })
		start = at
	}
	return stretches
}

function categoryOf({ activity, detail, this_project }: WatchSegment): string {
	if (this_project === "no") return DESIGN.has(activity) ? "other_project" : `${activity} (not this project)`
	return activity === "shopping_ordering" && FAB_HOUSE.test(detail) ? "pcb_fab_quote" : activity
}

const spanOf = (stretch: WatchSegment): string => `${clockOf(stretch.from_s)}-${clockOf(stretch.to_s)}`

/** How a recording's time splits, then every stretch that doesn't count, then how it ends. */
export function watchLines(label: string, result: WatchResult): string[] {
	const stretches = stretchesOf(result)
	const totals = new Map<string, number>()
	for (const stretch of stretches) {
		const category = categoryOf(stretch)
		totals.set(category, (totals.get(category) ?? 0) + stretch.to_s - stretch.from_s)
	}
	const take = (category: string): number => {
		const total = totals.get(category) ?? 0
		totals.delete(category)
		return total
	}
	const design = [...DESIGN, "pcb_fab_quote"].reduce((sum, category) => sum + take(category), 0)
	const shopping = take("shopping_ordering")
	const site = take("half_life_site")
	const rest = [...totals].toSorted((a, b) => b[1] - a[1]).map(([category, total]) => `${category} ${lengthOf(total)}`)
	const head = [
		`${label} (${lengthOf(result.duration)}) watched in full, every ${SAMPLE_SECONDS} s${result.gaps ? " (partly unchecked)" : ""}: design work on this project ${lengthOf(design)}`,
		shopping > 0 ? `, parts shopping ${lengthOf(shopping)} (counts unless excessive)` : "",
		site > 0 ? `, Half Life site for this project ${lengthOf(site)} (counts)` : "",
		rest.length > 0 ? `; not counted: ${rest.join(", ")}` : "",
	].join("")

	const listed = stretches.filter(stretch => stretch.this_project === "no" || !COUNTED.has(stretch.activity))
	const ending = stretches.filter(stretch => stretch.activity !== "idle_blank").slice(-2)
	return [
		head,
		...listed
			.slice(0, STRETCH_LIMIT)
			.map(
				stretch =>
					`  ${spanOf(stretch)} ${stretch.activity}${stretch.this_project === "no" ? " (not this project)" : ""}: ${stretch.detail}`,
			),
		...(listed.length > STRETCH_LIMIT ? [`  … ${listed.length - STRETCH_LIMIT} more short stretches`] : []),
		...(ending.length > 0
			? [
					`  Recording ends with: ${ending.map(stretch => `${spanOf(stretch)} ${stretch.activity}: ${stretch.detail}`).join("; ")}`,
				]
			: []),
	]
}
