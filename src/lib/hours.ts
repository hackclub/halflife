import { or } from "@prisma/orm-postgres/orm-client"
import "server-only"
import { Phase, type Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import {
	fetchProjectSeconds,
	measurePairOverlap,
	phaseWeekWindow,
	windowIntersection,
	windowRemainder,
} from "@/lib/hackatime"
import {
	capSubtraction,
	clipWindow,
	type Interval,
	type MeasuredWindow,
	overlapFromCache,
	overlapUncheckable,
	overlapWindowsFor,
	pairOverlapSeconds,
	parseCachedOverlap,
	type RecordedWindow,
	type RecordingsCoverage,
	timelapseWindow,
	type UndatedRecording,
} from "@/lib/hours-overlap"
import { countsTowardJournalHours, finiteHours, growthSinceReview, journalHoursOf } from "@/lib/hours-rollup"
import { type LapseTimelapse, listMyTimelapses, listPublicTimelapses } from "@/lib/lapse"
import { round2 } from "@/lib/money"
import { hidePendingCuts } from "@/lib/pending-cuts"
import db, { type DbOrTx } from "@/lib/prisma8"
import { formatDbTimestamp, parseNullableTimestamp } from "@/lib/time"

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

/**
 * One maker's Lapse recordings as coverage: the dated windows, the recordings that could not be windowed, and the Lapse ids already attached somewhere (so a live account read can tell its own recordings from orphans without asking twice).
 */
export interface MakerRecordings extends RecordingsCoverage {
	attachedIds: string[]
	undated: UndatedRecording[]
	windows: RecordedWindow[]
}

/** No recordings held: the coverage every default falls back to, so a missing entry reads as a complete set of none. */
export const emptyRecordings = (): MakerRecordings => ({ attachedIds: [], undated: [], unwindowed: false, windows: [] })

/**
 * Every Lapse recording this maker holds, with the window it covers when it has one.
 *
 * Nothing filters on the entry here. A recording's Hackatime time comes off the link whether its entry is live, deleted, or a tracked entry that claims nothing (see getHoursBreakdown). A recording row with no start or no duration has no window to ask Hackatime about; it is reported as `undated` rather than dropped, because dropped would read exactly like "no recordings", and the seconds it covers would count unchecked. A live account read dates it from Lapse.
 */
export async function makerRecordings(
	client: DbOrTx,
	userId: string,
	opts: { account?: boolean } = {},
): Promise<MakerRecordings> {
	const held = (await recordingsByOwner(client, [userId])).get(userId) ?? emptyRecordings()
	if (!opts.account) return held
	return mergeAccountRecordings(client, userId, held)
}

/**
 * Fold one page of the maker's Lapse account recordings into held coverage: the ones attached nowhere are orphans, and their windows count exactly like attached ones.
 *
 * A recording already attached keeps its stored window, label and all, rather than being re-read from the account; one stored with no window takes the window Lapse reports, under the label it was attached with. An orphan with no usable window is undated like an undated row.
 */
export function accountRecordings(held: MakerRecordings, timelapses: readonly LapseTimelapse[]): MakerRecordings {
	const windows = [...held.windows]
	const undated = [...held.undated]
	for (const t of timelapses) {
		const window = timelapseWindow(t.createdAt, t.durationSeconds)
		if (held.attachedIds.includes(t.id)) {
			const at = undated.findIndex(recording => recording.id === t.id)
			const stored = undated[at]
			if (stored && window) {
				windows.push({ hackatimeProject: stored.hackatimeProject ?? t.hackatimeProject, window })
				undated.splice(at, 1)
			}
			continue
		}
		if (window) windows.push({ hackatimeProject: t.hackatimeProject, window })
		else undated.push({ hackatimeProject: t.hackatimeProject, id: t.id })
	}
	return { attachedIds: held.attachedIds, undated, unwindowed: held.unwindowed, windows }
}

/** Pages of a maker's published timelapses read in one account merge. Fifty a page, so this bounds the account at a thousand recordings – past that the coverage reads unwindowed rather than pretending it was all seen. */
const ACCOUNT_PAGE_LIMIT = 20

/**
 * Held coverage plus the maker's Lapse account, for the reads that decide money (a live breakdown, a cache warm).
 *
 * Recordings in the account that were never picked into a journal entry are invisible to the database read, and their sittings' Hackatime seconds would count with no devlog behind them – lapse data with nothing to decide on. Reading the account closes that; heartbeats alone never have to stand in for a recording nobody attached. A maker who never linked Lapse has no account to read and the held coverage stands.
 *
 * Lapse tokens last 30 days with no refresh, so a maker who linked and stopped recording loses the owner's read. That must not hold their approval hostage to a sign-in they have no reason to make: their public recordings are read without a token instead. Those carry no Hackatime project, so they are measured against every link (see `windowsForLink`), and unlisted ones go unseen – the same coverage a maker who never linked Lapse gets. Only a Lapse that cannot be read at all, which a retry resolves, flags the coverage unwindowed.
 */
async function mergeAccountRecordings(client: DbOrTx, userId: string, held: MakerRecordings): Promise<MakerRecordings> {
	try {
		let coverage = held
		let cursor: string | undefined
		for (let page = 0; page < ACCOUNT_PAGE_LIMIT; page++) {
			const { nextCursor, timelapses } = await listMyTimelapses(userId, cursor)
			coverage = accountRecordings(coverage, timelapses)
			if (!nextCursor) return coverage
			cursor = nextCursor
		}
		return { ...coverage, unwindowed: true }
	} catch (err) {
		const lapse = await client.orm.public.Account.where({ providerId: "lapse", userId })
			.orderBy(row => row.updatedAt.desc())
			.select("accountId")
			.first()
		if (!lapse) return held
		if (!(err instanceof HttpError && err.code === "LAPSE_NOT_LINKED")) return { ...held, unwindowed: true }
		try {
			return accountRecordings(held, await listPublicTimelapses(lapse.accountId))
		} catch {
			return { ...held, unwindowed: true }
		}
	}
}

/**
 * The recordings of many makers at once, keyed by owner: `makerRecordings` for a batch.
 *
 * `userIds` scopes the read. Null reads every maker, for the admin reports that cover the whole programme. Entries are not filtered by state, for the reason in `makerRecordings`.
 */
export async function recordingsByOwner(
	client: DbOrTx,
	userIds: readonly string[] | null,
): Promise<Map<string, MakerRecordings>> {
	const withRecording = client.orm.public.WorkSession.where(session => session.timelapses.some())
	const sessions = await (userIds
		? withRecording.where(session => session.themeProject.some(project => project.userId.in(userIds)))
		: withRecording
	)
		.select("id")
		.include("themeProject", project => project.select("userId"))
		.include("timelapses", timelapse =>
			timelapse.select("coveredSeconds", "externalId", "hackatimeProject", "recordedAt"),
		)
		.all()

	const byOwner = new Map<string, MakerRecordings>()
	for (const s of sessions) {
		if (!s.themeProject) throw new Error(`session ${s.id} has no project`)
		const held = byOwner.get(s.themeProject.userId) ?? emptyRecordings()
		for (const t of s.timelapses) {
			if (t.externalId) held.attachedIds.push(t.externalId)
			const window = timelapseWindow(parseNullableTimestamp(t.recordedAt), t.coveredSeconds)
			if (window) held.windows.push({ hackatimeProject: t.hackatimeProject ?? null, window })
			else held.undated.push({ hackatimeProject: t.hackatimeProject ?? null, id: t.externalId ?? null })
		}
		byOwner.set(s.themeProject.userId, held)
	}
	return byOwner
}

/**
 * Ask Hackatime how much of a project it tracked inside each window, clipped to the week the link counts.
 *
 * This is the deduplication itself: Hackatime is the one that says how many of a project's seconds fall inside a recording, rather than this file intersecting its own copy of the project's spans with the recording. Each window is one stats request, and the answers are kept per window so a later read can tell which windows it already knows.
 *
 * `weeks` is the stretch the link still counts after any pair subtraction – one window normally, the remainder
 * either side of the shared stretch for a twice-linked BUILD link, and null only for a phase with no week at
 * all (warm-ups measure against the whole recording). An empty list is a week the pair took entirely, which
 * measures zero instead of falling back to the recording.
 *
 * Stops at the first failure and returns no windows: a partial measurement would subtract some of a recording's time and not the rest, which is worse than none.
 */
async function measureOverlap(
	hackatimeUserId: string,
	project: string,
	windows: readonly Interval[],
	weeks: readonly { fromSeconds: number; toSeconds: number }[] | null,
): Promise<{ error?: string; windows: MeasuredWindow[] }> {
	const measured: MeasuredWindow[] = []
	for (const window of windows) {
		const clips =
			weeks === null
				? [window]
				: weeks.flatMap(week => {
						const clipped = clipWindow(window, week)
						return clipped ? [clipped] : []
					})
		if (clips.length === 0) {
			measured.push({ end: window.end, seconds: 0, start: window.start })
			continue
		}
		let seconds = 0
		for (const clipped of clips) {
			const result = await fetchProjectSeconds(hackatimeUserId, project, {
				fromSeconds: clipped.start,
				toSeconds: clipped.end,
			})
			// Hackatime leaves a project out of a windowed list when it logged nothing in that window, so missing here is a measured zero. A renamed or deleted project is caught by the link's own fetch, which reads stale and blocks the approval.
			if (result.stale && !result.notFound) return { error: result.error ?? "unknown error", windows: [] }
			seconds += result.seconds
		}
		measured.push({ end: window.end, seconds, start: window.start })
	}
	return { windows: measured }
}

function sumSeconds(measured: readonly MeasuredWindow[]): number {
	return measured.reduce((sum, m) => sum + m.seconds, 0)
}

/**
 * Measure a link's overlap and cache it, best effort, when its cache does not already cover the windows.
 *
 * Called when a recording is attached, off the response path. Without it the deduplicated number only appears once something forces a live fetch – which today means the approval itself, so a reviewer would open a submission, read one Hackatime total, and watch a different one get approved underneath them.
 *
 * Failures are swallowed on purpose: every failure mode already degrades to "the overlap could not be checked", which the approval path reports. Throwing would fail a journal entry over a problem that does not affect it.
 */
export async function refreshOverlap(themeProjectId: string, phase: Phase, held?: MakerRecordings): Promise<void> {
	try {
		const otherPhase = phase === Phase.BUILD ? Phase.DESIGN : Phase.BUILD
		const [project, links, siblings] = await Promise.all([
			db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
				.select("theme", "userId")
				.include("user", user => user.select("hackatimeUserId"))
				.first(),
			db.orm.public.HackatimeLink.where({ phase, themeProjectId })
				.where(link => or(link.hoursApproved.isNull(), link.claimedSecondsAtReview.isNotNull()))
				.select("cachedOverlap", "hackatimeProject", "id")
				.all(),
			phase === Phase.BUILD
				? db.orm.public.HackatimeLink.where({ phase: otherPhase, themeProjectId }).select("hackatimeProject").all()
				: Promise.resolve([] as { hackatimeProject: string }[]),
		])
		const hackatimeUserId = project?.user ? project.user.hackatimeUserId : null
		if (!hackatimeUserId || !project || links.length === 0) return

		const recordings = held ?? (await makerRecordings(db, project.userId, { account: true }))
		// The week is read once for the phase, however many links it covers. A BUILD link whose name DESIGN also
		// carries measures against the remainder after the shared stretch, like the live breakdown does.
		const week = phaseWeekWindow(project.theme, phase, project.userId, themeProjectId)
		const designWeek =
			phase === Phase.BUILD ? phaseWeekWindow(project.theme, Phase.DESIGN, project.userId, themeProjectId) : null
		const pairedNames = new Set(siblings.map(l => l.hackatimeProject))
		for (const link of links)
			await warmLink(
				link,
				hackatimeUserId,
				async () => {
					const w = await week
					if (!w) return null
					if (phase !== Phase.BUILD || !pairedNames.has(link.hackatimeProject) || !designWeek) return [w]
					const dw = await designWeek
					return windowRemainder(w, dw ? windowIntersection(w, dw) : null)
				},
				recordings.windows,
			)
	} catch (err) {
		// A cache warm that failed is the same as one that never ran, but say so in the log.
		console.error("[hours] cache warm failed:", err)
	}
}

/** One link's identity for warming: enough to ask Hackatime again and to decide whether it needs asking. */
export interface OverlapWarmTarget {
	cachedOverlap?: unknown
	hackatimeProject: string
	id: string
	phase: Phase
	themeProjectId: string
	/** The maker who owns the link, so a recording made under this project but attached elsewhere can be found and measured for. */
	userId: string
}

const key = (projectId: string, phase: Phase) => `${projectId}/${phase}`

/**
 * Warm the overlap cache for a batch of links, for the scheduled sync.
 *
 * The deduplication rests entirely on the cached measurements, and until now only two moments ever wrote them: attaching a recording, and an approval that reads live. Every screen in between – the trail, the project page, the project cards – reads the cache, and finding it cold reports the same sitting twice with nothing on the page to say the check never ran. A participant who recorded while Lapse or Hackatime was briefly unreachable never got a warm cache at all, so their project showed the doubled total until they happened to be approved.
 *
 * Batched, because the sync walks every link every fifteen minutes and cannot afford a query each. The recordings come back in one read per batch rather than one per link, grouped by owner, because a recording attached in one week can be the one a link in another is measured against. A Hackatime request is made only for a link whose cache does not already hold a measurement for each of its windows.
 */
export async function warmLinkOverlap(
	targets: readonly OverlapWarmTarget[],
): Promise<{ warmed: number; failed: number; pairWarmed: number; pairFailed: number }> {
	if (targets.length === 0) return { failed: 0, pairFailed: 0, pairWarmed: 0, warmed: 0 }
	const projectIds = [...new Set(targets.map(t => t.themeProjectId))]
	const userIds = [...new Set(targets.map(t => t.userId))]

	const [recordingsByUser, projects] = await Promise.all([
		recordingsByOwner(db, userIds),
		db.orm.public.ThemeProject.where(project => project.id.in(projectIds))
			.select("id", "theme", "userId")
			.include("user", user => user.select("hackatimeUserId"))
			.all(),
	])
	// Each owner's account joins the batch read, so a recording attached nowhere is warmed for too – the sync is what keeps the next approval from meeting it cold.
	for (const userId of userIds)
		recordingsByUser.set(
			userId,
			await mergeAccountRecordings(db, userId, recordingsByUser.get(userId) ?? emptyRecordings()),
		)
	const projectById = new Map(projects.map(p => [p.id, p] as const))

	// Twice-linked names on the batch projects, read once: they decide both whose Lapse overlap is measured
	// against the remainder after the shared stretch and which BUILD links get a pair measurement below.
	const pairRows = await db.orm.public.HackatimeLink.where(link => link.themeProjectId.in(projectIds))
		.select("hackatimeProject", "id", "phase", "themeProjectId")
		.all()
	const phasesByName = new Map<string, Set<Phase>>()
	const buildByName = new Map<string, string>()
	for (const row of pairRows) {
		const k = `${row.themeProjectId}/${row.hackatimeProject}`
		if (!phasesByName.has(k)) phasesByName.set(k, new Set())
		phasesByName.get(k)?.add(row.phase)
		if (row.phase === Phase.BUILD) buildByName.set(k, row.id)
	}
	const pairedNamesByProject = new Map<string, Set<string>>()
	for (const [k, phases] of phasesByName) {
		if (!(phases.has(Phase.BUILD) && phases.has(Phase.DESIGN))) continue
		const [projectId, ...nameParts] = k.split("/")
		const name = nameParts.join("/")
		if (!pairedNamesByProject.has(projectId ?? "")) pairedNamesByProject.set(projectId ?? "", new Set())
		pairedNamesByProject.get(projectId ?? "")?.add(name)
	}

	// The week each project-phase counts is the same for every link on it, so it is read at most once per batch, and only for a link that needs measuring.
	const weeks = new Map<string, Promise<{ fromSeconds: number; toSeconds: number } | null>>()
	const weekFor = (project: { id: string; theme: Theme; userId: string }, phaseFor: Phase) => {
		const k = key(project.id, phaseFor)
		if (!weeks.has(k)) weeks.set(k, phaseWeekWindow(project.theme, phaseFor, project.userId, project.id))
		return weeks.get(k) ?? Promise.resolve(null)
	}
	let warmed = 0
	let failed = 0
	for (const target of targets) {
		const project = projectById.get(target.themeProjectId)
		const hackatimeUserId = project?.user?.hackatimeUserId ?? null
		if (!project || !hackatimeUserId) continue
		const outcome = await warmLink(
			{ cachedOverlap: target.cachedOverlap, hackatimeProject: target.hackatimeProject, id: target.id },
			hackatimeUserId,
			async () => {
				const w = await weekFor(project, target.phase)
				if (!w) return null
				if (
					target.phase !== Phase.BUILD
					|| !pairedNamesByProject.get(target.themeProjectId)?.has(target.hackatimeProject)
				)
					return [w]
				const dw = await weekFor(project, Phase.DESIGN)
				return windowRemainder(w, dw ? windowIntersection(w, dw) : null)
			},
			(recordingsByUser.get(target.userId) ?? emptyRecordings()).windows,
		)
		if (outcome === "warmed") warmed += 1
		if (outcome === "failed") failed += 1
	}

	// The shared stretch of a twice-linked project is warmed in the same batch, for the same reason the Lapse
	// overlap is: a screen that reads the cache between the link and the approval must not report the shared
	// seconds twice, and an approval must not meet the pair measurement cold. Only a BUILD link whose name also
	// sits on DESIGN has a pair to measure.
	let pairWarmed = 0
	let pairFailed = 0
	for (const [k, phases] of phasesByName) {
		if (!(phases.has(Phase.BUILD) && phases.has(Phase.DESIGN))) continue
		const buildId = buildByName.get(k)
		if (!buildId) continue
		try {
			const measured = await measurePairOverlap(buildId)
			if (measured.unknown) pairFailed += 1
			else pairWarmed += 1
		} catch (err) {
			pairFailed += 1
			console.error("[hours] pair overlap warm failed:", err)
		}
	}
	return { failed, pairFailed, pairWarmed, warmed }
}

/**
 * Measure one link's overlap for the recordings that name it, unless its cache already has every window.
 *
 * Shared by the attach path and the sync, so a warmed cache and a refreshed one hold the same thing.
 */
async function warmLink(
	link: { cachedOverlap?: unknown; hackatimeProject: string; id: string },
	hackatimeUserId: string,
	weekOf: () => Promise<readonly { fromSeconds: number; toSeconds: number }[] | null>,
	recordings: readonly RecordedWindow[],
): Promise<"warmed" | "cached" | "failed" | "none"> {
	const windows = overlapWindowsFor(recordings, link.hackatimeProject)
	if (windows.length === 0) return "none"
	if (overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap)) !== null) return "cached"

	const measured = await measureOverlap(hackatimeUserId, link.hackatimeProject, windows, await weekOf())
	if (measured.error) {
		// Recorded, never used to decide anything. The next run tries again, and until it succeeds the reading is flagged as unchecked rather than quietly believed.
		await db.orm.public.HackatimeLink.where({ id: link.id })
			.updateFirst({ overlapFetchError: measured.error })
			.catch(err => console.error(`[hours] recording overlap fetch error for link ${link.id} failed:`, err))
		return "failed"
	}
	try {
		await db.orm.public.HackatimeLink.where({ id: link.id }).updateFirst({
			cachedOverlap: { windows: measured.windows },
			overlapFetchError: null,
			overlapFetchedAt: formatDbTimestamp(new Date()),
		})
	} catch (err) {
		// The cache write is the warming: reporting "warmed" for a write that failed would count a cold cache as warm.
		console.error(`[hours] writing overlap cache for link ${link.id} failed:`, err)
		return "failed"
	}
	return "warmed"
}
