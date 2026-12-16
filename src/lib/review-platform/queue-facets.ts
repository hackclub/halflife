import { STARTER_PROJECTS } from "@/lib/config/onboarding"
import { scheduleForWeek, themeLabel, WARMUP_THEME } from "@/lib/config/program"
import { Phase } from "@/lib/enums"
import type { QueueFacets } from "@/lib/review-platform/queue-filters"
import type { ReviewFacets } from "@/lib/review-platform/types"
import { DAY_MS } from "@/lib/time"

/** A program week as the queue names it: the warm-up, or the theme and phase scheduled for it. */
export function weekLabel(week: number): string {
	if (week === 0) return WARMUP_THEME.label
	const schedule = scheduleForWeek(week)
	if (!schedule) return `Week ${week}`
	return `Week ${week} · ${themeLabel(schedule.theme.id)} ${schedule.phase === Phase.DESIGN ? "design" : "build"}`
}

export interface FacetRow {
	/** When the hand-in was submitted, as the stored timestamp text. Only the waits read it; the pickers ignore it like every other extra column. */
	createdAt?: string
	starter: string | null
	tier: number | null
	week: number | null
}

function starterMatches(filter: string, starter: string | null): boolean {
	if (filter === "") return true
	if (filter === "any") return starter !== null
	if (filter === "none") return starter === null
	return starter === filter
}

/** Whether a row passes every facet but `skip`, which is the one whose picker is being counted. */
const facetMatches = (row: FacetRow, facets: QueueFacets, skip: keyof QueueFacets): boolean =>
	(skip === "week" || facets.week === null || row.week === facets.week)
	&& (skip === "tier" || facets.tier === null || row.tier === facets.tier)
	&& (skip === "starter" || starterMatches(facets.starter, row.starter))

function countBy<K>(rows: FacetRow[], key: (row: FacetRow) => K | null): Map<K, number> {
	const counts = new Map<K, number>()
	for (const row of rows) {
		const value = key(row)
		if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
	}
	return counts
}

const keep = (count: number, value: string, chosen: string): boolean => count > 0 || value === chosen

const numbered = (counts: Map<number, number>, chosen: number | null, label: (value: number) => string) => {
	if (chosen !== null && !counts.has(chosen)) counts.set(chosen, 0)
	return [...counts]
		.toSorted(([a], [b]) => a - b)
		.map(([value, count]) => ({ count, label: label(value), value: String(value) }))
}

/**
 * The options each picker offers, counted over the current tab under every other filter, so an option's number is what choosing it would list.
 *
 * An option with nothing in it is left out unless it is the one chosen, which stays so the picker can still show it and switch back.
 */
export function facetOptions(rows: FacetRow[], facets: QueueFacets): ReviewFacets {
	const weekCounts = countBy(
		rows.filter(row => facetMatches(row, facets, "week")),
		row => row.week,
	)
	const tierCounts = countBy(
		rows.filter(row => facetMatches(row, facets, "tier")),
		row => row.tier,
	)
	const starterRows = rows.filter(row => facetMatches(row, facets, "starter"))
	const starterCounts = countBy(starterRows, row => row.starter)
	const ownIdea = starterRows.filter(row => row.starter === null).length
	return {
		starters: [
			{ count: starterRows.length - ownIdea, label: "any starter", value: "any" },
			...STARTER_PROJECTS.map(starter => ({
				count: starterCounts.get(starter.id) ?? 0,
				label: starter.title,
				value: starter.id,
			})),
			{ count: ownIdea, label: "own idea", value: "none" },
		].filter(option => keep(option.count, option.value, facets.starter)),
		tiers: numbered(tierCounts, facets.tier, tier => `Tier ${tier}`),
		weeks: numbered(weekCounts, facets.week, weekLabel),
	}
}

/**
 * How long the current tab's ships have been waiting: the oldest age and the median age, in whole days.
 *
 * Computed from the facet rows the pickers already read (their submitted-at now rides along), so the header figure cannot disagree with the list under it. The median is the middle age (the upper of the two middles on an even count) – the value half the queue is older than, which is the number a reviewer scanning for staleness actually needs. Null when nothing is waiting.
 */
export function queueWaits(
	createdAts: readonly number[],
	now: number,
): { medianDays: number; oldestDays: number } | null {
	if (createdAts.length === 0) return null
	const ages = createdAts.map(at => Math.max(0, Math.floor((now - at) / DAY_MS))).toSorted((a, b) => a - b)
	return { medianDays: ages[Math.floor(ages.length / 2)] ?? 0, oldestDays: ages.at(-1) ?? 0 }
}
