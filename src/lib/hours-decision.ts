import "server-only"
import type { Phase } from "@/lib/enums"
import {
	emptyRecordings,
	getHoursBreakdown,
	type HoursBreakdown,
	type MakerRecordings,
	makerRecordings,
	refreshOverlap,
} from "@/lib/hours"
import db from "@/lib/prisma8"

/** How long a review screen reuses one maker's coverage. A decision never does. */
const REVIEW_RECORDINGS_MS = 60_000
const reviewRecordings = new Map<string, { at: number; recordings: MakerRecordings }>()

/**
 * The coverage a phase's decision is measured with: every recording the maker holds, their Lapse account included.
 *
 * It asks Lapse, so it is read before a transaction and passed in. `reuse` accepts a reading up to a minute old, for the screens and saves around a decision rather than the decision itself.
 */
export async function decisionRecordings(
	themeProjectId: string,
	phase: Phase,
	opts: { reuse?: boolean } = {},
): Promise<MakerRecordings> {
	const link = await db.orm.public.HackatimeLink.where({ phase, themeProjectId })
		.select("id")
		.include("themeProject", project => project.select("userId"))
		.first()
	if (!link?.themeProject) return emptyRecordings()
	const { userId } = link.themeProject
	const now = Date.now()
	const held = opts.reuse ? reviewRecordings.get(userId) : undefined
	if (held && now - held.at < REVIEW_RECORDINGS_MS) return held.recordings

	const recordings = await makerRecordings(db, userId, { account: true })
	for (const [id, entry] of reviewRecordings) if (now - entry.at >= REVIEW_RECORDINGS_MS) reviewRecordings.delete(id)
	// A failed reading is not kept, so a reload asks again.
	if (!recordings.unwindowed) reviewRecordings.set(userId, { at: now, recordings })
	return recordings
}

/**
 * The breakdown a review screen shows: measured with the coverage an approval would use, so it is the total an approval would pay.
 *
 * A recording nobody has measured yet is measured here once, or the screen would ask for an hours override the approval does not need.
 */
export async function reviewBreakdown(
	themeProjectId: string,
	phase: Phase,
	opts: { asDecided?: boolean } = {},
): Promise<HoursBreakdown> {
	const recordings = await decisionRecordings(themeProjectId, phase, { reuse: true })
	const breakdown = await getHoursBreakdown(themeProjectId, phase, { ...opts, recordings })
	if (!breakdown.hackatimeOverlapUnknown || recordings.unwindowed) return breakdown
	await refreshOverlap(themeProjectId, phase, recordings)
	return getHoursBreakdown(themeProjectId, phase, { ...opts, recordings })
}
