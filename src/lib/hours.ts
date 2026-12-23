import "server-only"
import { Phase } from "@/lib/enums"
import {
	fetchProjectSeconds,
	measurePairOverlap,
	phaseWeekWindow,
	windowIntersection,
	windowRemainder,
} from "@/lib/hackatime"
import {
	capSubtraction,
	overlapFromCache,
	overlapUncheckable,
	overlapWindowsFor,
	pairOverlapSeconds,
	parseCachedOverlap,
} from "@/lib/hours-overlap"
import { measureOverlap, sumSeconds } from "@/lib/hours-overlap-cache"
import { emptyRecordings, type MakerRecordings, makerRecordings } from "@/lib/hours-recordings"
import { countsTowardJournalHours, finiteHours, growthSinceReview, journalHoursOf } from "@/lib/hours-rollup"
import { round2 } from "@/lib/money"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db, { type DbOrTx } from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

export { refreshOverlap, warmLinkOverlap } from "@/lib/hours-overlap-cache"
export type { MakerRecordings } from "@/lib/hours-recordings"
export { accountRecordings, emptyRecordings, makerRecordings, recordingsByOwner } from "@/lib/hours-recordings"
export type { CoinSplit, LinkRow, SessionRow } from "@/lib/hours-rollup"
export {
	buildCoinsFor,
	countsTowardJournalHours,
	designCoinsFor,
	finiteHours,
	journalHoursOf,
	rollUpHours,
} from "@/lib/hours-rollup"

/** One linked Hackatime project's time in a breakdown. */
export interface HackatimeLinkHours {
	/** The reviewer's figure, which replaces the computed one. Null until a reviewer sets it. */
	approvedSeconds: number | null
	/** Tracked less overlap: what the link counts unless a reviewer sets it. */
	claimedSeconds: number
	id: string
	/** False when no timelapse is filed under this Hackatime project, or the overlap with them could not be read, so nothing was subtracted. */
	overlapChecked: boolean
	/** Seconds taken off because a timelapse already covers them. */
	overlapSeconds: number
	/**
	 * False when DESIGN also links this project and the two phases' windows meet, but the shared seconds could
	 * not be measured or read back, so nothing was taken off for them. True when there is no sibling, the
	 * windows are apart, or the measurement stands.
	 */
	pairChecked: boolean
	/** Seconds taken off because DESIGN counts them too. BUILD only; always zero on DESIGN, which keeps them. */
	pairOverlapSeconds: number
	project: string
	/** What Hackatime reports for the phase's week. */
	trackedSeconds: number
}

export interface HoursBreakdown {
	/** journalHours + hackatimeHours. The reviewer's default. */
	computedTotal: number
	/** frozenTotal ?? computedTotal. The number every caller should use. */
	effectiveHours: number
	/** This phase's frozen hours on ThemeProject, once its review has landed. */
	frozenTotal: number | null

	/** What Hackatime counts before a reviewer sets a link's hours: tracked time less the overlap with timelapses. The Hackatime half of the claim. */
	hackatimeClaimedHours: number
	/** Hackatime as counted: each link's reviewer-set hours where there are any, else its computed time. */
	hackatimeHours: number
	/** Each linked Hackatime project, so the review can show and cut them one by one. */
	hackatimeLinks: HackatimeLinkHours[]
	/**
	 * Seconds taken back off Hackatime because a Lapse recording of the same sitting already sits under this link's project. Reported so the number on the review page is explainable rather than just smaller than Hackatime says.
	 */
	hackatimeOverlapSeconds: number
	/**
	 * True when an overlap may exist but Hackatime could not be asked about it – the stats call failed, or failed because the participant has Hackatime's public stats off. Deliberately NOT folded into `hackatimeStale`: that one blocks an approval outright, and a participant who turned public stats off must not become permanently unapprovable. It surfaces as a warning to be weighed.
	 */
	hackatimeOverlapUnknown: boolean
	/**
	 * Seconds taken back off BUILD Hackatime because DESIGN counts the same stretch of the same tracked
	 * project. Reported like `hackatimeOverlapSeconds`, so the number on the review page is explainable.
	 */
	hackatimePairOverlapSeconds: number
	/**
	 * True when a BUILD link's tracked project also backs DESIGN, the two windows meet, and the shared seconds
	 * could not be measured – a failed fetch, a missing window, or a cached measurement taken for bounds an
	 * extension has since moved. Blocks finalisation like the Lapse unknown, unless hours are set explicitly.
	 */
	hackatimePairOverlapUnknown: boolean
	/** True when any link fell back to its cache. Blocks finalisation. */
	hackatimeStale: boolean
	journalEntryCount: number
	/** Sum over MANUAL sessions of (hoursApproved ?? hoursClaimed). */
	journalHours: number
	/** The same sum of hoursClaimed only, so the UI can show reviewer deflation. */
	journalHoursClaimed: number
	/** timelapseSeconds / claimed seconds, clamped to [0, 1]. */
	timelapseCoverage: number

	/** Evidence only. Never part of any total. */
	timelapseSeconds: number
}

/**
 * Journal hours and Hackatime hours are additive. Timelapse is not.
 *
 * A timelapse is a recording *of* a session whose hours were already claimed, so adding its duration is a straight double-count. It surfaces instead as `timelapseCoverage` – a session claiming six hours with five hours of timelapse reads very differently from one with none.
 *
 * Hackatime time under a Lapse recording comes off the link whatever the entry is. A recording on a live MANUAL entry is the maker's claim, counted there. A recording on a tracked entry, or on a deleted one, is not a devlog: its sitting is not claimed through the journal, so the Hackatime time it was filmed over does not count either. The tracked time has to be shown with a devlog, and a Lapse clip with no devlog is not verifiable.
 *
 * A tracked project linked to both phases of this project counts its shared stretch once, as DESIGN. On BUILD
 * the seconds Hackatime tracked inside the intersection of the two windows are measured (`measurePairOverlap`)
 * and come off before the Lapse subtraction, which is then measured against the remainder – so BUILD never pays
 * for DESIGN's seconds and a recording inside the stretch is never taken off twice. Unmeasured, it is flagged
 * like an unchecked Lapse overlap rather than counted twice in silence.
 *
 * `client` runs the reads on a transaction instead of the shared pool, which is how the decision path reads the total it freezes under the maker's credit lock: the number that ends up frozen has to be the one read while nothing else can be rewriting the rows behind it. The live Hackatime fetches stay outside any transaction – they are network I/O with a ten second timeout and retries, and holding a connection (and a lock) open for them would be far worse than the race it closes.
 */
export async function getHoursBreakdown(
	themeProjectId: string,
	phase: Phase,
	/** `hidePendingCuts` reads the breakdown as the maker sees it: a reviewer's cut that does not apply yet is left out (see lib/pending-cuts). Display only – never for a total that is frozen or paid. */
	opts: {
		/** Read a standing approval: a link counts what it counted when it was approved, not what it has tracked since (see `settleHackatimeLinks`). */
		asDecided?: boolean
		client?: DbOrTx
		hidePendingCuts?: boolean
		live?: boolean
		/** The coverage to measure with, from `decisionRecordings`. A decision passes the same one to every read it makes, so the total it checks is the total it freezes. */
		recordings?: MakerRecordings
	} = {},
): Promise<HoursBreakdown> {
	const live = opts.live ?? false
	const client: DbOrTx = opts.client ?? db

	const [project, storedSessions, storedLinks, siblingLinks] = await Promise.all([
		client.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("approvedHours", "buildStatus", "designApprovedHours", "designStatus", "theme", "userId")
			.include("submissions", submissions => submissions.select("createdAt", "phase"))
			.include("user", user => user.select("hackatimeUserId"))
			.first(),
		client.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
			.select("hoursApproved", "hoursClaimed", "hoursSource", "phase", "reviewedAt")
			.include("timelapses", timelapse => timelapse.select("coveredSeconds"))
			.all(),
		client.orm.public.HackatimeLink.where({ phase, themeProjectId })
			.select(
				"cachedOverlap",
				"cachedPairOverlap",
				"cachedSeconds",
				"claimedSecondsAtReview",
				"hackatimeProject",
				"hoursApproved",
				"id",
				"phase",
				"reviewedAt",
			)
			.all(),
		// The other phase's links, read only on BUILD: DESIGN keeps the shared seconds, so only a BUILD
		// breakdown has a pair to take off, and only for names DESIGN also carries.
		phase === Phase.BUILD
			? client.orm.public.HackatimeLink.where({ phase: Phase.DESIGN, themeProjectId })
					.select("hackatimeProject", "id")
					.all()
			: Promise.resolve([] as { hackatimeProject: string; id: string }[]),
	])

	const sessions = opts.hidePendingCuts ? hidePendingCuts(storedSessions, () => project) : storedSessions
	const links = opts.hidePendingCuts ? hidePendingCuts(storedLinks, () => project) : storedLinks

	let journalHours = 0
	let journalHoursClaimed = 0
	let timelapseSeconds = 0
	for (const s of sessions) {
		// A tracked entry contributes no journal time, and its timelapses must not land in a coverage ratio whose denominator excludes them either.
		if (!countsTowardJournalHours(s)) continue
		for (const t of s.timelapses) timelapseSeconds += t.coveredSeconds ?? 0
		journalHours += journalHoursOf(s)
		journalHoursClaimed += finiteHours(s.hoursClaimed)
	}

	let hackatimeHours = 0
	let hackatimeClaimedSeconds = 0
	const hackatimeLinks: HackatimeLinkHours[] = []
	let hackatimeStale = false
	let hackatimeOverlapSeconds = 0
	let hackatimeOverlapUnknown = false
	let hackatimePairOverlapSeconds = 0
	let hackatimePairOverlapUnknown = false
	if (project && !project.user) throw new Error(`project ${themeProjectId} has no owner`)
	const hackatimeUserId = project?.user?.hackatimeUserId ?? null
	// Week-scoped like the link route: the live re-read must answer the same question the link was created with, or a refresh would silently swap the week's hours for the all-time total. Warm-ups keep the all-time total (no week to scope to).
	const liveWindow =
		live && hackatimeUserId && project
			? await phaseWeekWindow(project.theme, phase, project.userId, themeProjectId)
			: null
	// The stretch both phases count, for a BUILD breakdown whose tracked project DESIGN also carries. Read only
	// when such a sibling exists, so the ordinary breakdown pays no window reads for a pair it does not have.
	// A missing window is its own flag rather than a null intersection: disjoint windows are checked and cost
	// nothing, while an unwindowable phase can never be measured apart.
	const pairedNames = new Set(siblingLinks.map(l => l.hackatimeProject))
	let pairIntersection: { fromSeconds: number; toSeconds: number } | null = null
	let pairWindowMissing = false
	if (phase === Phase.BUILD && project && links.some(l => pairedNames.has(l.hackatimeProject))) {
		const [buildWindow, designWindow] = await Promise.all([
			phaseWeekWindow(project.theme, Phase.BUILD, project.userId, themeProjectId),
			phaseWeekWindow(project.theme, Phase.DESIGN, project.userId, themeProjectId),
		])
		pairWindowMissing = !buildWindow || !designWindow
		pairIntersection = buildWindow && designWindow ? windowIntersection(buildWindow, designWindow) : null
	}
	// Every Lapse recording this maker holds, from any project, phase and entry state. A link's overlap is measured against all of them, because a sitting filmed in one week can be tracked on a link in another.
	const recordings =
		links.length === 0 || !project
			? emptyRecordings()
			: (opts.recordings ?? (await makerRecordings(client, project.userId, { account: live })))

	for (const link of links) {
		// A reviewer override replaces the live value permanently, so there is nothing to fetch and nothing that can go stale. It is also a human decision made against a breakdown that already showed the overlap, so it stands untouched: the subtraction is for computed values.
		const windows = overlapWindowsFor(recordings.windows, link.hackatimeProject)
		// A link reviewed with a record of what it counted then is worked out like any other below, so later work is added. One without keeps the reviewer's figure alone.
		if (link.hoursApproved !== null && link.claimedSecondsAtReview === null) {
			hackatimeHours += link.hoursApproved
			// Still read from the cache, so the claim and the review show what the reviewer cut from.
			const tracked = link.cachedSeconds ?? 0
			// The pair is display-only here, like the Lapse cache above: the counted figure is the reviewer's,
			// and this branch sets neither breakdown unknown flag, because an approval leaning on a reviewer's
			// own number does not lean on a measurement. The pair comes off the claim first, so the Lapse
			// subtraction caps at what the pair left.
			let pairSubtracted = 0
			let pairChecked = true
			if (pairedNames.has(link.hackatimeProject) && pairWindowMissing) pairChecked = false
			else if (pairedNames.has(link.hackatimeProject) && pairIntersection) {
				const pair = pairOverlapSeconds(link.cachedPairOverlap, pairIntersection)
				if (pair === null) pairChecked = false
				else pairSubtracted = capSubtraction(tracked, pair)
			}
			const cached = windows.length > 0 ? overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap)) : null
			const subtracted = cached === null ? 0 : capSubtraction(tracked - pairSubtracted, cached)
			hackatimeClaimedSeconds += tracked - pairSubtracted - subtracted
			hackatimeLinks.push({
				approvedSeconds: Math.round(link.hoursApproved * 3600),
				claimedSeconds: tracked - pairSubtracted - subtracted,
				id: link.id,
				overlapChecked: cached !== null,
				overlapSeconds: subtracted,
				pairChecked,
				pairOverlapSeconds: pairSubtracted,
				project: link.hackatimeProject,
				trackedSeconds: tracked,
			})
			continue
		}
		let linkSeconds = 0
		if (live && hackatimeUserId) {
			const result = await fetchProjectSeconds(hackatimeUserId, link.hackatimeProject, liveWindow ?? undefined)
			if (result.stale) {
				hackatimeStale = true
				linkSeconds = link.cachedSeconds ?? 0
			} else {
				linkSeconds = result.seconds
				await client.orm.public.HackatimeLink.where({ id: link.id }).updateFirst({
					cachedAt: formatDbTimestamp(new Date()),
					cachedSeconds: result.seconds,
					lastFetchError: null,
				})
			}
		} else {
			if (link.cachedSeconds === null) hackatimeStale = true
			linkSeconds = link.cachedSeconds ?? 0
		}

		// Subtract the minutes this link counted that a Lapse recording of the same sitting already covers. Without this the same sitting is paid twice, or paid as Hackatime time with no devlog behind it. A link with no recording naming it has nothing to compare, and no request to make.
		// A recording with no window cannot be asked about at all: its tracked seconds, if any, stay in this total but the overlap reads as unchecked, which blocks an approval that leans on it. Only for a link the recording could belong to, by the same label rule as the windows.
		const uncheckable = overlapUncheckable(recordings, link.hackatimeProject)
		let lapseUnknown = uncheckable
		let pairUnknown = false
		const trackedSeconds = linkSeconds

		// The shared stretch with DESIGN, taken off BUILD before any Lapse subtraction so the two never take
		// the same second. Live reads measure it now (and store it for the cached read the decision freezes
		// from); cached reads take it only when the stored measurement was taken for exactly the bounds both
		// windows now meet at – an extension granted since would have moved them, and the moved stretch is
		// unchecked rather than guessed at.
		const paired = pairedNames.has(link.hackatimeProject)
		let pairChecked = true
		let pairSubtracted = 0
		if (paired && pairWindowMissing) {
			pairChecked = false
			pairUnknown = true
		} else if (paired && pairIntersection) {
			let pairSeconds: number | null = null
			if (live && hackatimeUserId) {
				const measured = await measurePairOverlap(link.id)
				if (
					!measured.unknown
					&& measured.seconds !== null
					&& measured.intersection?.fromSeconds === pairIntersection.fromSeconds
					&& measured.intersection?.toSeconds === pairIntersection.toSeconds
				)
					pairSeconds = measured.seconds
			} else pairSeconds = pairOverlapSeconds(link.cachedPairOverlap, pairIntersection)
			if (pairSeconds === null) {
				pairChecked = false
				pairUnknown = true
			} else {
				pairSubtracted = capSubtraction(linkSeconds, pairSeconds)
				hackatimePairOverlapSeconds += pairSubtracted
				linkSeconds -= pairSubtracted
			}
		}

		let overlap: number | null = null
		if (windows.length > 0) {
			if (live && hackatimeUserId) {
				// Measured against what BUILD still counts after the pair came off, so a recording inside the
				// shared stretch is not subtracted a second time.
				const effectiveWeeks =
					liveWindow === null ? null : windowRemainder(liveWindow, paired ? pairIntersection : null)
				const measured = await measureOverlap(hackatimeUserId, link.hackatimeProject, windows, effectiveWeeks)
				overlap = measured.error ? null : sumSeconds(measured.windows)
				await client.orm.public.HackatimeLink.where({ id: link.id }).updateFirst(
					measured.error
						? { overlapFetchError: measured.error }
						: {
								cachedOverlap: { windows: measured.windows },
								overlapFetchError: null,
								overlapFetchedAt: formatDbTimestamp(new Date()),
							},
				)
			} else overlap = overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap))
			// Unknown, not zero: the link may well carry the same minutes a recording covers, and nothing here can say. Nothing is subtracted, so the risk is the status quo double count rather than an underpayment.
			if (overlap === null) lapseUnknown = true
		}
		let lapseSubtracted = 0
		if (overlap !== null) {
			lapseSubtracted = capSubtraction(linkSeconds, overlap)
			hackatimeOverlapSeconds += lapseSubtracted
			linkSeconds -= lapseSubtracted
		}

		const decided = opts.asDecided ? link.claimedSecondsAtReview : null
		if (decided !== null) linkSeconds = decided
		const growth = growthSinceReview(link.claimedSecondsAtReview, linkSeconds)
		const counted = link.hoursApproved === null ? linkSeconds / 3600 : link.hoursApproved + growth / 3600
		// A reviewed link with nothing new leans on the reviewer's figure alone, so an unmeasured overlap says nothing about it.
		if (decided === null && (link.hoursApproved === null || growth > 0)) {
			hackatimeOverlapUnknown ||= lapseUnknown
			hackatimePairOverlapUnknown ||= pairUnknown
		}
		hackatimeHours += counted
		hackatimeClaimedSeconds += linkSeconds
		hackatimeLinks.push({
			approvedSeconds: link.hoursApproved === null ? null : Math.round(counted * 3600),
			claimedSeconds: linkSeconds,
			id: link.id,
			overlapChecked: overlap !== null && !uncheckable,
			overlapSeconds: lapseSubtracted,
			pairChecked,
			pairOverlapSeconds: pairSubtracted,
			project: link.hackatimeProject,
			trackedSeconds: decided === null ? trackedSeconds : decided + pairSubtracted + lapseSubtracted,
		})
	}

	const claimedSeconds = journalHoursClaimed * 3600
	const computedTotal = round2(journalHours + hackatimeHours)
	// Each phase freezes its own hours. Reading the build's column for a design breakdown would report a design as already-frozen the moment its build was approved, and hand the reviewer the wrong phase's number.
	const frozenTotal = (phase === Phase.DESIGN ? project?.designApprovedHours : project?.approvedHours) ?? null

	return {
		computedTotal,
		effectiveHours: frozenTotal ?? computedTotal,
		frozenTotal,
		hackatimeClaimedHours: round2(hackatimeClaimedSeconds / 3600),
		hackatimeHours: round2(hackatimeHours),
		hackatimeLinks,
		hackatimeOverlapSeconds,
		hackatimeOverlapUnknown,
		hackatimePairOverlapSeconds,
		hackatimePairOverlapUnknown,
		hackatimeStale,
		journalEntryCount: sessions.length,
		journalHours: round2(journalHours),
		journalHoursClaimed: round2(journalHoursClaimed),
		timelapseCoverage: claimedSeconds > 0 ? Math.min(1, timelapseSeconds / claimedSeconds) : 0,
		timelapseSeconds,
	}
}
