import "server-only"
import { Phase } from "@/lib/enums"
import { fetchProjectSeconds, measurePairOverlap, phaseWeekWindow } from "@/lib/hackatime"
import {
	capSubtraction,
	clipWindow,
	type Interval,
	type MeasuredWindow,
	overlapFromCache,
	overlapWindowsFor,
	parseCachedOverlap,
	type RecordedWindow,
	type RecordingsCoverage,
	timelapseWindow,
} from "@/lib/hours-overlap"
import { countsTowardJournalHours, finiteHours, journalHoursOf } from "@/lib/hours-rollup"
import { type LapseTimelapse, listMyTimelapses } from "@/lib/lapse"
import { round2 } from "@/lib/money"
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
 * `client` runs the reads on a transaction instead of the shared pool, which is how the decision path reads the total it freezes under the maker's credit lock: the number that ends up frozen has to be the one read while nothing else can be rewriting the rows behind it. The live Hackatime fetches stay outside any transaction – they are network I/O with a ten second timeout and retries, and holding a connection (and a lock) open for them would be far worse than the race it closes.
 */
export async function getHoursBreakdown(
	themeProjectId: string,
	phase: Phase,
	opts: { client?: DbOrTx; live?: boolean } = {},
): Promise<HoursBreakdown> {
	const live = opts.live ?? false
	const client: DbOrTx = opts.client ?? db

	const [project, sessions, links] = await Promise.all([
		client.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("approvedHours", "designApprovedHours", "theme", "userId")
			.include("user", user => user.select("hackatimeUserId"))
			.first(),
		client.orm.public.WorkSession.where({ deletedAt: null, phase, themeProjectId })
			.select("hoursApproved", "hoursClaimed", "hoursSource")
			.include("timelapses", timelapse => timelapse.select("coveredSeconds"))
			.all(),
		client.orm.public.HackatimeLink.where({ phase, themeProjectId })
			.select("cachedOverlap", "cachedSeconds", "hackatimeProject", "hoursApproved", "id")
			.all(),
	])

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
	if (project && !project.user) throw new Error(`project ${themeProjectId} has no owner`)
	const hackatimeUserId = project?.user?.hackatimeUserId ?? null
	// Week-scoped like the link route: the live re-read must answer the same question the link was created with, or a refresh would silently swap the week's hours for the all-time total. Warm-ups keep the all-time total (no week to scope to).
	const liveWindow =
		live && hackatimeUserId && project
			? await phaseWeekWindow(project.theme, phase, project.userId, themeProjectId)
			: null
	// Every Lapse recording this maker holds, from any project, phase and entry state. A link's overlap is measured against all of them, because a sitting filmed in one week can be tracked on a link in another.
	const recordings =
		links.length === 0 || !project
			? emptyRecordings()
			: await makerRecordings(client, project.userId, { account: live })

	for (const link of links) {
		// A reviewer override replaces the live value permanently, so there is nothing to fetch and nothing that can go stale. It is also a human decision made against a breakdown that already showed the overlap, so it stands untouched: the subtraction is for computed values.
		const windows = overlapWindowsFor(recordings.windows, link.hackatimeProject)
		if (link.hoursApproved !== null) {
			hackatimeHours += link.hoursApproved
			// Still read from the cache, so the claim and the review show what the reviewer cut from.
			const tracked = link.cachedSeconds ?? 0
			const cached = windows.length > 0 ? overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap)) : null
			const subtracted = cached === null ? 0 : capSubtraction(tracked, cached)
			hackatimeClaimedSeconds += tracked - subtracted
			hackatimeLinks.push({
				approvedSeconds: Math.round(link.hoursApproved * 3600),
				claimedSeconds: tracked - subtracted,
				id: link.id,
				overlapChecked: cached !== null,
				overlapSeconds: subtracted,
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
				await client.orm.public.HackatimeLink.where({ id: link.id }).update({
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
		// A recording with no window cannot be asked about at all: its tracked seconds, if any, stay in this total but the overlap reads as unchecked, which blocks an approval that leans on it.
		if (recordings.unwindowed) hackatimeOverlapUnknown = true
		const trackedSeconds = linkSeconds
		let overlap: number | null = null
		if (windows.length > 0) {
			if (live && hackatimeUserId) {
				const measured = await measureOverlap(hackatimeUserId, link.hackatimeProject, windows, liveWindow)
				overlap = measured.error ? null : sumSeconds(measured.windows)
				await client.orm.public.HackatimeLink.where({ id: link.id }).update(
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
			if (overlap === null) hackatimeOverlapUnknown = true
		}
		if (overlap !== null) {
			const subtracted = capSubtraction(linkSeconds, overlap)
			hackatimeOverlapSeconds += subtracted
			linkSeconds -= subtracted
		}

		hackatimeHours += linkSeconds / 3600
		hackatimeClaimedSeconds += linkSeconds
		hackatimeLinks.push({
			approvedSeconds: null,
			claimedSeconds: linkSeconds,
			id: link.id,
			overlapChecked: overlap !== null && !recordings.unwindowed,
			overlapSeconds: trackedSeconds - linkSeconds,
			project: link.hackatimeProject,
			trackedSeconds,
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
		hackatimeStale,
		journalEntryCount: sessions.length,
		journalHours: round2(journalHours),
		journalHoursClaimed: round2(journalHoursClaimed),
		timelapseCoverage: claimedSeconds > 0 ? Math.min(1, timelapseSeconds / claimedSeconds) : 0,
		timelapseSeconds,
	}
}

/**
 * One maker's Lapse recordings as coverage: the dated windows, whether any recording could not be windowed, and the Lapse ids already attached somewhere (so a live account read can tell its own recordings from orphans without asking twice).
 */
export interface MakerRecordings extends RecordingsCoverage {
	attachedIds: string[]
	windows: RecordedWindow[]
}

/** No recordings held: the coverage every default falls back to, so a missing entry reads as a complete set of none. */
export const emptyRecordings = (): MakerRecordings => ({ attachedIds: [], unwindowed: false, windows: [] })

/**
 * Every Lapse recording this maker holds, with the window it covers when it has one.
 *
 * Nothing filters on the entry here. A recording's Hackatime time comes off the link whether its entry is live, deleted, or a tracked entry that claims nothing (see getHoursBreakdown). A recording row with no start or no duration has no window to ask Hackatime about; it is reported as `unwindowed` rather than dropped, because dropped would read exactly like "no recordings", and the seconds it covers would count unchecked.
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
 * A recording already attached is skipped – its stored window stands, label and all, rather than being re-read from the account. An orphan with no usable window flags the coverage unwindowed like an undated row does.
 */
export function accountRecordings(held: MakerRecordings, timelapses: readonly LapseTimelapse[]): MakerRecordings {
	const windows = [...held.windows]
	let { unwindowed } = held
	for (const t of timelapses) {
		if (held.attachedIds.includes(t.id)) continue
		const window = timelapseWindow(t.createdAt, t.durationSeconds)
		if (window) windows.push({ hackatimeProject: t.hackatimeProject, window })
		else unwindowed = true
	}
	return { attachedIds: held.attachedIds, unwindowed, windows }
}

/** Pages of a maker's published timelapses read in one account merge. Fifty a page, so this bounds the account at a thousand recordings – past that the coverage reads unwindowed rather than pretending it was all seen. */
const ACCOUNT_PAGE_LIMIT = 20

/**
 * Held coverage plus the maker's Lapse account, for the reads that decide money (a live breakdown, a cache warm).
 *
 * Recordings in the account that were never picked into a journal entry are invisible to the database read, and their sittings' Hackatime seconds would count with no devlog behind them – lapse data with nothing to decide on. Reading the account closes that; heartbeats alone never have to stand in for a recording nobody attached. A maker who never linked Lapse has no account to read and the held coverage stands; one who linked and let the 30-day token lapse may well hold orphans, so an unreadable account flags the coverage unwindowed instead of empty.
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
	} catch {
		const linked = await client.orm.public.Account.where({ providerId: "lapse", userId }).select("id").first()
		return linked ? { ...held, unwindowed: true } : held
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
			else held.unwindowed = true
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
 * Stops at the first failure and returns no windows: a partial measurement would subtract some of a recording's time and not the rest, which is worse than none.
 */
async function measureOverlap(
	hackatimeUserId: string,
	project: string,
	windows: readonly Interval[],
	week: { fromSeconds: number; toSeconds: number } | null,
): Promise<{ error?: string; windows: MeasuredWindow[] }> {
	const measured: MeasuredWindow[] = []
	for (const window of windows) {
		const clipped = clipWindow(window, week)
		if (!clipped) {
			measured.push({ end: window.end, seconds: 0, start: window.start })
			continue
		}
		const result = await fetchProjectSeconds(hackatimeUserId, project, {
			fromSeconds: clipped.start,
			toSeconds: clipped.end,
		})
		// Hackatime leaves a project out of a windowed list when it logged nothing in that window, so missing here is a measured zero. A renamed or deleted project is caught by the link's own fetch, which reads stale and blocks the approval.
		if (result.stale && !result.notFound) return { error: result.error ?? "unknown error", windows: [] }
		measured.push({ end: window.end, seconds: result.seconds, start: window.start })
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
export async function refreshOverlap(themeProjectId: string, phase: Phase): Promise<void> {
	try {
		const [project, links] = await Promise.all([
			db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
				.select("theme", "userId")
				.include("user", user => user.select("hackatimeUserId"))
				.first(),
			db.orm.public.HackatimeLink.where({ hoursApproved: null, phase, themeProjectId })
				.select("cachedOverlap", "hackatimeProject", "id")
				.all(),
		])
		const hackatimeUserId = project?.user ? project.user.hackatimeUserId : null
		if (!hackatimeUserId || !project || links.length === 0) return

		const recordings = await makerRecordings(db, project.userId, { account: true })
		// The week is read once for the phase, however many links it covers.
		const week = phaseWeekWindow(project.theme, phase, project.userId, themeProjectId)
		for (const link of links) await warmLink(link, hackatimeUserId, () => week, recordings.windows)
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

	// The week each project-phase counts is the same for every link on it, so it is read at most once per batch, and only for a link that needs measuring.
	const weeks = new Map<string, Promise<{ fromSeconds: number; toSeconds: number } | null>>()
	let warmed = 0
	let failed = 0
	for (const target of targets) {
		const project = projectById.get(target.themeProjectId)
		const hackatimeUserId = project?.user?.hackatimeUserId ?? null
		if (!project || !hackatimeUserId) continue
		const k = key(target.themeProjectId, target.phase)
		if (!weeks.has(k)) weeks.set(k, phaseWeekWindow(project.theme, target.phase, project.userId, project.id))
		const outcome = await warmLink(
			{ cachedOverlap: target.cachedOverlap, hackatimeProject: target.hackatimeProject, id: target.id },
			hackatimeUserId,
			() => weeks.get(k) ?? Promise.resolve(null),
			(recordingsByUser.get(target.userId) ?? emptyRecordings()).windows,
		)
		if (outcome === "warmed") warmed += 1
		if (outcome === "failed") failed += 1
	}

	// The shared stretch of a twice-linked project is warmed in the same batch, for the same reason the Lapse
	// overlap is: a screen that reads the cache between the link and the approval must not report the shared
	// seconds twice, and an approval must not meet the pair measurement cold. Only a BUILD link whose name also
	// sits on DESIGN has a pair to measure, found from the batch projects' links read once here.
	const pairRows =
		projectIds.length === 0
			? []
			: await db.orm.public.HackatimeLink.where(link => link.themeProjectId.in(projectIds))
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
	weekOf: () => Promise<{ fromSeconds: number; toSeconds: number } | null>,
	recordings: readonly RecordedWindow[],
): Promise<"warmed" | "cached" | "failed" | "none"> {
	const windows = overlapWindowsFor(recordings, link.hackatimeProject)
	if (windows.length === 0) return "none"
	if (overlapFromCache(windows, parseCachedOverlap(link.cachedOverlap)) !== null) return "cached"

	const measured = await measureOverlap(hackatimeUserId, link.hackatimeProject, windows, await weekOf())
	if (measured.error) {
		// Recorded, never used to decide anything. The next run tries again, and until it succeeds the reading is flagged as unchecked rather than quietly believed.
		await db.orm.public.HackatimeLink.where({ id: link.id })
			.update({ overlapFetchError: measured.error })
			.catch(err => console.error(`[hours] recording overlap fetch error for link ${link.id} failed:`, err))
		return "failed"
	}
	try {
		await db.orm.public.HackatimeLink.where({ id: link.id }).update({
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
