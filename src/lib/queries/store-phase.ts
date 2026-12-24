import "server-only"
import { type HoursSource, Phase, PhaseStatus } from "@/lib/enums"
import { type LinkRow, type makerRecordings, rollUpHours } from "@/lib/hours"
import { countsTowardJournalHours, finiteHours } from "@/lib/hours-rollup"
import { round2 } from "@/lib/money"
import { isPhaseDecided } from "@/lib/program"
import type { SessionLog } from "@/lib/types"

/** One checkpoint's state, in the shape the client store keeps them. */
export interface CheckpointSnapshot {
	artefacts: number
	at?: number
	caption?: string
	done: boolean
	log: SessionLog[]
	minutes: number
}

interface SessionRow {
	hoursApproved: number | null
	hoursClaimed: number
}

/** What a reviewer accepted, falling back to what was claimed. */
function minutesOf(session: SessionRow): number {
	return Math.round(finiteHours(session.hoursApproved ?? session.hoursClaimed) * 60)
}

/**
 * One phase of one project, written under the key prefix it is addressed by: `w<week>` for a season week, `wu-<id>` for a warm-up project, which has no week of its own. Returns the phase's off-book hours; a season week also records them, and its status, against its week number.
 */
export function recordPhase(input: {
	hackatimeStaleWeeks: number[]
	linkRows: readonly (LinkRow & { phase: Phase; themeProjectId: string })[]
	offBookHours: { [_: number]: number }
	overlapUncheckedWeeks: number[]
	phase: Phase
	phaseStatusByWeek: { [_: number]: PhaseStatus }
	prefix: string
	progress: { [_: string]: CheckpointSnapshot }
	project: {
		approvedHours: number | null
		buildStatus: PhaseStatus
		designApprovedHours: number | null
		designStatus: PhaseStatus
		description: string | null
		id: string
		requestedTier: number | null
		tier: number | null
		title: string | null
	}
	recordings: Awaited<ReturnType<typeof makerRecordings>>
	sessions: readonly {
		content: string | null
		createdAt: Date
		effectiveDate: string | null
		hoursApproved: number | null
		hoursClaimed: number
		hoursSource: HoursSource
		id: string
		media: readonly unknown[]
		phase: Phase
		themeProjectId: string
		timelapses: readonly { externalId: string | null }[]
		title: string
	}[]
	submissions: readonly { createdAt: Date; phase: Phase; themeProjectId: string }[]
	week?: number
}): number {
	const {
		hackatimeStaleWeeks,
		linkRows,
		offBookHours,
		overlapUncheckedWeeks,
		phase,
		phaseStatusByWeek,
		prefix,
		progress,
		project,
		recordings,
		sessions,
		submissions,
		week,
	} = input
	const id = (suffix: string) => `${prefix}-${suffix}`

	const phaseSessions = sessions.filter(s => s.themeProjectId === project.id && s.phase === phase)
	const phaseLinks = linkRows.filter(l => l.themeProjectId === project.id && l.phase === phase)

	// Week one's project comes into existence through the first checkpoint rather than a project form, so the node that stands for it is different and is already recorded above. A warm-up has no such node at all.
	if (phase === Phase.DESIGN && week !== undefined && week > 1) {
		// Whether a tier has been chosen at all, rather than which one: the project node is about the form being filled in, and a tier written before a decision still counts as one having been chosen.
		const tierChosen = project.requestedTier !== null || project.tier !== null
		if (project.title && project.description && tierChosen)
			progress[id("project")] = {
				artefacts: 0,
				done: true,
				log: [],
				minutes: 0,
			}
	}

	for (const [index, session] of phaseSessions.entries())
		progress[id(`entry-${index + 1}`)] = {
			artefacts: session.media.length,
			at: session.createdAt.getTime(),
			done: true,
			log: [
				{
					at: session.createdAt.getTime(),
					body: session.content ?? session.title,
					clips: session.timelapses.flatMap(t => (t.externalId ? [t.externalId] : [])),
					day: session.effectiveDate ?? undefined,
					id: session.id,
					minutes: minutesOf(session),
				},
			],
			minutes: minutesOf(session),
		}

	// The newest hand-in dates the node; the status says whether it stands. A week taken back out of review (or reopened by an admin) is `update_requested`, with its old submission rows still there, and it has to read as not handed in, or the trail would hide the live entry and the Submit it needs again. Decided phases and one still in review stay handed in. `findLast` and not `find`, because the rows come back oldest first and the newest hand-in is the one that counts.
	const submission = submissions.findLast(s => s.themeProjectId === project.id && s.phase === phase)
	const status = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
	if (week !== undefined) phaseStatusByWeek[week] = status
	if (status === PhaseStatus.in_review || isPhaseDecided(status))
		progress[id("submit")] = {
			artefacts: 0,
			at: submission?.createdAt.getTime(),
			done: true,
			log: [],
			minutes: 0,
		}

	// What the phase is worth, minus what its entries already account for. `rollUpHours` is the function the ledger uses, so the trail's gates and the reviewer's totals cannot answer this differently.
	const frozen = phase === Phase.DESIGN ? project.designApprovedHours : project.approvedHours
	const { effectiveHours, hackatimeOverlapUnknown, hackatimePairOverlapUnknown } = rollUpHours(
		phaseSessions,
		phaseLinks,
		frozen,
		recordings,
	)
	// A HACKATIME_TRACKED entry contributes zero to `effectiveHours`, so it must contribute zero here too, or the subtraction double-counts it.
	const entryHours = phaseSessions.reduce((n, s) => n + (countsTowardJournalHours(s) ? minutesOf(s) / 60 : 0), 0)
	const offBook = Math.max(0, round2(effectiveHours - entryHours))
	if (week !== undefined) offBookHours[week] = offBook
	// Collected rather than warned about here: this snapshot feeds the trail and every project page, and the thing a participant needs to know is on the week total they are reading, not in a log. An unmeasured shared
	// stretch is unchecked in the same sense as an unmeasured Lapse overlap, so it badges the week the same way.
	if (
		(hackatimeOverlapUnknown || hackatimePairOverlapUnknown)
		&& week !== undefined
		&& !overlapUncheckedWeeks.includes(week)
	)
		overlapUncheckedWeeks.push(week)
	// A link that never synced, or last failed to, with no reviewer hours standing on it may be missing recent coding time from that same total. Collected the same way, for the same reason: the week total is where the maker reads it.
	if (
		phaseLinks.some(
			link =>
				(link.hoursApproved === null || typeof link.claimedSecondsAtReview === "number")
				&& (link.cachedSeconds === null || (link.lastFetchError !== null && link.lastFetchError !== undefined)),
		)
		&& week !== undefined
		&& !hackatimeStaleWeeks.includes(week)
	)
		hackatimeStaleWeeks.push(week)
	return offBook
}
