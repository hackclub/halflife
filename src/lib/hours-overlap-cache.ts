import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { Phase, type Theme } from "@/lib/enums"
import {
	fetchProjectSeconds,
	measurePairOverlap,
	phaseWeekWindow,
	windowIntersection,
	windowRemainder,
} from "@/lib/hackatime"
import {
	clipWindow,
	type Interval,
	type MeasuredWindow,
	overlapFromCache,
	overlapWindowsFor,
	parseCachedOverlap,
	type RecordedWindow,
} from "@/lib/hours-overlap"
import {
	emptyRecordings,
	type MakerRecordings,
	makerRecordings,
	mergeAccountRecordings,
	recordingsByOwner,
} from "@/lib/hours-recordings"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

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
export async function measureOverlap(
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

export function sumSeconds(measured: readonly MeasuredWindow[]): number {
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
