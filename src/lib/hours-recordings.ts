import "server-only"
import { HttpError } from "@/lib/errors"
import {
	type RecordedWindow,
	type RecordingsCoverage,
	timelapseWindow,
	type UndatedRecording,
} from "@/lib/hours-overlap"
import { type LapseTimelapse, listMyTimelapses, listPublicTimelapses } from "@/lib/lapse"
import type { DbOrTx } from "@/lib/prisma8"
import { parseNullableTimestamp } from "@/lib/time"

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
export async function mergeAccountRecordings(
	client: DbOrTx,
	userId: string,
	held: MakerRecordings,
): Promise<MakerRecordings> {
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
