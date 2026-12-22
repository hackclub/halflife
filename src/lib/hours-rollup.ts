import { COINS_PER_HOUR } from "@/lib/config/program"
import { getTierOrThrow } from "@/lib/config/tiers"
import { HoursSource } from "@/lib/enums"
import {
	capSubtraction,
	overlapFromCache,
	overlapUncheckable,
	overlapWindowsFor,
	parseCachedOverlap,
	parseCachedPairOverlap,
	type RecordingsCoverage,
} from "@/lib/hours-overlap"
import { round2 } from "@/lib/money"

/**
 * The summation half of the hours breakdown, and the coins an approval mints: pure functions over rows a
 * caller has already loaded, so the rules that decide what people are paid sit in one testable place with no
 * queries behind them.
 *
 * `rollUpHours`'s recordings default is the empty coverage `emptyRecordings` in `lib/hours` returns, minus
 * its `attachedIds`: the rollup reads only the coverage fields (`windows`, `undated`, `unwindowed`).
 */

/** No recordings held, as a fresh coverage object per call – the default `rollUpHours` falls back to. */
const noRecordings = (): RecordingsCoverage => ({ undated: [], unwindowed: false, windows: [] })

/**
 * The summation half of getHoursBreakdown, separated so a caller that has already loaded sessions and links in bulk can apply the SAME rules without issuing three more queries per project.
 *
 * Extracted rather than reimplemented: these rules decide what people are paid, and a second copy that drifts is a second answer to "how many hours is this".
 */
export interface SessionRow {
	hoursApproved: number | null
	hoursClaimed: number
	hoursSource: HoursSource
}

export interface LinkRow {
	/** The Hackatime seconds measured inside each recording window that names this link. See parseCachedOverlap. */
	cachedOverlap?: unknown
	/**
	 * The seconds measured in the stretch both phases count, on a BUILD link whose tracked project also backs
	 * DESIGN. Only BUILD rows carry it (DESIGN keeps the shared seconds); a caller that does not select it gets
	 * no subtraction, exactly as a caller that passes no recordings gets no Lapse deduplication.
	 */
	cachedPairOverlap?: unknown
	cachedSeconds: number | null
	/** What the link counted when the reviewer set hoursApproved; see `reviewedLinkHours`. */
	claimedSecondsAtReview?: number | null
	/** The Hackatime project's name, which is how a recording is paired with this link. */
	hackatimeProject?: string
	hoursApproved: number | null
	/**
	 * Why the last sync failed, when it did. Optional because most readers of a link row never select it; the store snapshot selects it to badge weeks whose tracked time may be missing (see `hackatimeStaleWeeks` there).
	 */
	lastFetchError?: string | null
}

/**
 * A stored hours figure, or zero when it is not a number.
 *
 * These decide what people are paid, and the rows come from Prisma selects that a caller can narrow – one that forgot `hoursApproved` hands over `undefined`, which is not `null`, so the override branch below would add it and turn the entire total into NaN. NaN is worse than a wrong number here because it is not visibly wrong: it renders as `NaNh` in exactly one place, silently, and the rest of the phase still looks plausible. A missing figure is read as zero, which is a defensible total rather than a broken one.
 */
export function finiteHours(value: number | null | undefined): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0
}

/** Whether a session carries journal hours at all. A HACKATIME_TRACKED entry is evidence only: its time arrives through the link, so it contributes zero wherever journal hours are summed. */
export function countsTowardJournalHours(session: Pick<SessionRow, "hoursSource">): boolean {
	return session.hoursSource !== HoursSource.HACKATIME_TRACKED
}

/** One session's journal hours: what a reviewer approved, else what was claimed, guarded; zero for a tracked entry. The one spelling of the sum every surface was re-typing (with the NaN guard only here). */
export function journalHoursOf(session: SessionRow): number {
	return countsTowardJournalHours(session) ? finiteHours(session.hoursApproved ?? session.hoursClaimed) : 0
}

/**
 * The most hours a reviewer without MANAGE_CREDIT may approve for one journal entry: the larger of what
 * was claimed and an approval already on the row, so restating an approved number stays possible.
 *
 * Both halves of the decision path draw this ceiling, and each said so in a comment naming the other –
 * which is the drift risk this module exists to remove, so the expression lives here once. Guarded like
 * every figure here: an unguarded NaN ceiling makes `approved > ceiling` false and silently waves any
 * approval through.
 */
export function sessionCeilingHours(row: Pick<SessionRow, "hoursApproved" | "hoursClaimed">): number {
	return Math.max(finiteHours(row.hoursClaimed), finiteHours(row.hoursApproved))
}

/**
 * The same ceiling for a Hackatime link: tracked seconds rounded up to the two decimals an approval
 * carries (so approving the displayed total is not refused by its own rounding), or what the link
 * already stood at, whichever is larger.
 */
export function hackatimeCeilingHours(row: Pick<LinkRow, "cachedSeconds" | "hoursApproved">): number {
	return Math.max(finiteHours(row.hoursApproved), Math.ceil((finiteHours(row.cachedSeconds) / 3600) * 100) / 100)
}

/** Whether a reviewer has set this link's hours by hand, which replaces the computed value outright. */
function isOverride(value: number | null | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value)
}

/** Seconds a reviewed link has counted since the reviewer set its hours. Zero when there is no record of what it counted then. */
export function growthSinceReview(claimedSecondsAtReview: number | null | undefined, claimedSeconds: number): number {
	return typeof claimedSecondsAtReview === "number" ? Math.max(0, claimedSeconds - claimedSecondsAtReview) : 0
}

/** How much a reviewer's figure took off a link. Time counted since the cut is on both sides of the gap, so it is taken out. */
export function hoursCutFrom(
	link: Pick<LinkRow, "cachedSeconds" | "claimedSecondsAtReview" | "hoursApproved">,
): number {
	const tracked = finiteHours(link.cachedSeconds)
	return (tracked - growthSinceReview(link.claimedSecondsAtReview, tracked)) / 3600 - finiteHours(link.hoursApproved)
}

export function rollUpHours(
	sessions: readonly SessionRow[],
	links: readonly LinkRow[],
	frozenTotal: number | null,
	/**
	 * Every Lapse recording the maker holds (see makerRecordings), as coverage: the dated windows plus whether any recording could not be windowed. A caller that does not pass them gets no deduplication at all, so every caller that shows a total must.
	 */
	recordings: RecordingsCoverage = noRecordings(),
): {
	journalHours: number
	hackatimeHours: number
	hackatimeOverlapSeconds: number
	/**
	 * True when a link has a recording under its name but its cached measurement does not cover that recording – so the subtraction did not run and the total still carries the overlap. The counterpart of `HoursBreakdown.hackatimeOverlapUnknown`, and for the same reason: a caller that shows this number cannot otherwise tell a deduplicated total from one that quietly was not.
	 */
	hackatimeOverlapUnknown: boolean
	/** Seconds taken off BUILD links because DESIGN already counts them – the shared stretch, paid once. */
	hackatimePairOverlapSeconds: number
	/**
	 * True when a link carries a pair measurement this did not write, so nothing was taken off for the shared
	 * stretch and the total may carry it twice. The counterpart of `hackatimeOverlapUnknown` for the pair cache;
	 * an absent measurement is not unknown here, because this pure function cannot see the sibling link.
	 */
	hackatimePairOverlapUnknown: boolean
	computedTotal: number
	effectiveHours: number
} {
	let journalHours = 0
	for (const s of sessions) journalHours += journalHoursOf(s)

	let hackatimeHours = 0
	let hackatimeOverlapSeconds = 0
	let hackatimeOverlapUnknown = false
	let hackatimePairOverlapSeconds = 0
	let hackatimePairOverlapUnknown = false
	for (const link of links) {
		// A reviewer override is a human decision against a breakdown that already showed the overlap. Untouched, exactly as in getHoursBreakdown, apart from what the link has counted since.
		const override = isOverride(link.hoursApproved) ? link.hoursApproved : null
		if (override !== null && typeof link.claimedSecondsAtReview !== "number") {
			hackatimeHours += override
			continue
		}
		let pairUnknown = false
		let lapseUnknown = false
		let pairSubtracted = 0
		let lapseSubtracted = 0
		let seconds = finiteHours(link.cachedSeconds)
		// The shared stretch comes off first, before any Lapse subtraction: the pair measurement and a recording
		// measured against the remainder are disjoint stretches, and taking the pair first caps the Lapse
		// subtraction at what is actually left. Only BUILD rows carry a pair measurement.
		const pair = parseCachedPairOverlap(link.cachedPairOverlap)
		if (link.cachedPairOverlap !== undefined && link.cachedPairOverlap !== null && pair === null) pairUnknown = true
		else if (pair) {
			const subtracted = capSubtraction(seconds, pair.seconds)
			pairSubtracted += subtracted
			seconds -= subtracted
		}
		if (overlapUncheckable(recordings, link.hackatimeProject ?? "")) lapseUnknown = true
		const windows = overlapWindowsFor(recordings.windows, link.hackatimeProject ?? "")
		if (windows.length > 0) {
			const overlap = overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap))
			if (overlap === null) lapseUnknown = true
			else {
				const subtracted = capSubtraction(seconds, overlap)
				lapseSubtracted += subtracted
				seconds -= subtracted
			}
		}

		const growth = override === null ? 0 : growthSinceReview(link.claimedSecondsAtReview, seconds)
		// A reviewed link with nothing new leans on the reviewer's figure alone, so an unmeasured overlap says nothing about it.
		if (override === null || growth > 0) {
			hackatimeOverlapUnknown ||= lapseUnknown
			hackatimePairOverlapUnknown ||= pairUnknown
		}
		if (override === null) {
			hackatimeOverlapSeconds += lapseSubtracted
			hackatimePairOverlapSeconds += pairSubtracted
		}
		hackatimeHours += override === null ? seconds / 3600 : override + growth / 3600
	}

	const computedTotal = round2(journalHours + hackatimeHours)
	return {
		computedTotal,
		effectiveHours: frozenTotal ?? computedTotal,
		hackatimeHours: round2(hackatimeHours),
		hackatimeOverlapSeconds,
		hackatimeOverlapUnknown,
		hackatimePairOverlapSeconds,
		hackatimePairOverlapUnknown,
		journalHours: round2(journalHours),
	}
}

/**
 * Coins a phase minted. Every coin is spendable on anything – the shop, or the printer goal – so there is a single pot and no locked fund.
 *
 * `banked` stays on the shape as a legacy field: rows minted before the pots were merged still carry a banked half, and the review reconcile zeroes that half out (moving it to spendable) the next time an old approval is re-decided. New mints always report it as zero.
 *
 * A type alias rather than an interface on purpose: this gets written into the audit row's JSON payload, and Prisma's `InputJsonValue` only accepts types with an implicit index signature, which interfaces do not have.
 */
// oxlint-disable-next-line typescript/consistent-type-definitions
export type CoinSplit = {
	/** Legacy locked half. Always zero on new mints. */
	banked: number
	/** Every coin earned. Spendable on anything. */
	spendable: number
	total: number
}

/**
 * Coins minted by an approved DESIGN phase.
 *
 * Two layers and the order matters:
 *
 * [0, fundedHours)   → dollars, not coins. The parts grant; it buys the BOM. [fundedHours, ∞)   → spendable coins, 5 per hour.
 *
 * `fundedHours` is the block the grant actually bought, and the tier's own hours by default. A declined grant buys no parts, so no hours are spoken for and every approved hour pays 5 coins – turning the money down must not also forfeit the work the tier would have funded.
 *
 * The printer on the wall no longer sizes any of this: a tier decides how many hours the project itself eats, and everything past that is simply earned. What a machine asks per week is still paced in ./config/printers.ts, but that pace is guidance the goal tracker reads – warnings, never a second pot of money.
 *
 * Undershooting needs no special case: an approval below the funded line earns nothing and the participant falls behind their own pace, which is exactly what the goal tracker is for.
 */
export function designCoinsFor(tierId: number, approvedHours: number, opts: { fundedHours?: number } = {}): CoinSplit {
	const tier = getTierOrThrow(tierId)
	const spendable = earnCoins(Math.max(0, approvedHours - (opts.fundedHours ?? tier.fundingHours)))
	return { banked: 0, spendable, total: spendable }
}

/**
 * Coins minted by an approved BUILD phase.
 *
 * A build week has no BOM to pay for – the parts were bought with the design week's grant – so there is no funded block to clear and every hour earns 5 coins, spendable on anything.
 *
 * This half of the economy is what carries someone from what five design weeks earn to an actual printer: five build weeks at five hours is 125 coins, which is more than half the cheapest machine.
 */
export function buildCoinsFor(approvedHours: number): CoinSplit {
	const spendable = earnCoins(Math.max(0, approvedHours))
	return { banked: 0, spendable, total: spendable }
}

/**
 * Hours to coins, rounded UP.
 *
 * Up rather than down because the budget sheet paces in fractional hours – the A1 Mini asks 4.64 a week – and coins are whole. Flooring 4.64 * 5 = 23.2 to 23 loses a coin a week, which over five design weeks leaves an A1 Mini saver one coin short of the machine they were told they were on track for. Rounding up costs a handful of coins and keeps the promise the goal tracker makes.
 *
 * Uncapped here: the approved-hours input itself is bounded (`MAX_APPROVED_HOURS` in config/program), so a mistyped figure cannot mint an absurd sum through this path either. (A 250-coin mint cap lived here until Dec 2026; prod and snapshot ledgers showed no genuine approval ever reaching it, so it was removed rather than documented around.)
 */
function earnCoins(hours: number): number {
	// Rounded to millionths before the ceiling: the funded block is subtracted as a float, so 7.4 - 6 arrives as 1.4000000000000004 and times 5 as 7.000000000000002, which would otherwise mint an extra coin.
	const coins = Math.round(hours * COINS_PER_HOUR * 1e6) / 1e6
	return Math.ceil(coins)
}
