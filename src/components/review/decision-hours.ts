import type { HoursBreakdown } from "@/lib/hours"

type HackatimeFlags = Pick<HoursBreakdown, "hackatimeOverlapUnknown" | "hackatimePairOverlapUnknown" | "hackatimeStale">

/** Why the decision route refuses to approve on the computed Hackatime figure without an override (see `assertHackatimeCurrent`), or null when it doesn't. */
export function hackatimeUnsettledReason(breakdown: HackatimeFlags): string | null {
	if (breakdown.hackatimeStale) return "Hackatime is stale"
	if (breakdown.hackatimeOverlapUnknown) return "Hackatime's overlap with Lapse recordings couldn't be checked"
	if (breakdown.hackatimePairOverlapUnknown)
		return "Hackatime time the design phase also counts couldn't be measured apart"
	return null
}

/**
 * The hours override a draft holds: null when its box is empty, NaN when it isn't a number.
 *
 * The box only shows while Hackatime is unsettled, and its draft outlives that, so a figure typed then is ignored once the computed total can be used again.
 */
export function draftedOverride(typed: string, breakdown: HackatimeFlags): number | null {
	if (hackatimeUnsettledReason(breakdown) === null || typed.trim() === "") return null
	return Number(typed)
}
