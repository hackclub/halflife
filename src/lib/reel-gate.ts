import { isTruthy } from "@/lib/truthy"
import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { DESIGN_WEEKS, submissionReelKey } from "@/lib/config/program"
import { progressReelHours } from "@/lib/curriculum"
import { Phase, PhaseStatus, PostStatus, type Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { statusFor } from "@/lib/phase"
import db, { type DbOrTx } from "@/lib/prisma8"
import { isWeekOpen } from "@/lib/program"
import { warmupPhaseOf } from "@/lib/warmup"

/**
 * Deleting a reel, and the debt it leaves.
 *
 * A reel checkpoint is done while a live reel carries its key, so deleting the last one reopens the checkpoint by itself and the trail goes on showing it undone. What used to hold the rest of the map hostage no longer does: journaling and submitting proceed (the softening in P1 #17 – an accidentally deleted reel should not freeze weeks of work). The one refusal left is posting a *different* reel while one is owed, which points the maker at re-recording the owed one first.
 *
 * Only a week that can still take work can owe a reel. A week in review or decided keeps its reels as the record it was judged on, and a passed week can never be re-recorded, so neither can have a reel deleted from it. That is what keeps the debt payable: anything owed is always somewhere the maker can go and pay it.
 */

/** Idea and progress reels. The closing reel lives inside Submit, not on its own node. */
const REDOABLE = /^w([1-9]|10)-reel-(idea|\d{1,2})$/

const WARMUP_KEY = /^wu-([A-Za-z0-9_]+)-reel-/

function weekOfKey(key: string): number | null {
	const m = /^w(\d{1,2})-reel-/.exec(key)
	return m ? Number(m[1]) : null
}

/**
 * "your week 3 idea reel", "your week 2 15h progress reel".
 *
 * The hours come from `progressReelHours` rather than from arithmetic on the slot, because the two used to disagree: this said `slot * 10` while the trail put a build week's second reel at five hours, so an owed-reel message could name a mark the maker never had. One source, and the phase is read off the week the same way `reelLockReason` reads it.
 *
 * A warm-up's reel has no week to read a phase from, so it is named without one rather than guessed at – "your progress reel" is true; "your 15h progress reel" might not be.
 */
export function reelNameForKey(key: string): string {
	const week = weekOfKey(key)
	const slot = /-reel-(.+)$/.exec(key)?.[1]
	const progress = slot && /^\d+$/.test(slot)
	// `curriculum` names the phases in lower case, as the trail does; the Prisma enum is spelled the other way and is not what this takes.
	const phase = week === null ? null : week > DESIGN_WEEKS ? ("build" as const) : ("design" as const)
	const what = isTruthy(progress)
		? phase
			? `${progressReelHours(phase, Number(slot))}h progress reel`
			: "progress reel"
		: slot === "idea"
			? "idea reel"
			: "reel"
	return week ? `your week ${week} ${what}` : `your ${what}`
}

/**
 * Whether a checkpoint reel's week still lets its reels change. Null when it does; otherwise the reason, phrased for the maker.
 */
export async function reelLockReason(
	userId: string,
	themeProjectId: string | null,
	checkpointKey: string,
): Promise<string | null> {
	const week = weekOfKey(checkpointKey)
	// A warm-up's key names its project rather than a week.
	const warmupId = WARMUP_KEY.exec(checkpointKey)?.[1]
	const projectId = warmupId ?? (week ? themeProjectId : null)
	if (!projectId) return null
	const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: projectId, userId })
		.select("buildStatus", "designStatus", "warmupPhase")
		.first()
	if (!project) return null
	const phase = warmupId ? warmupPhaseOf(project) : week && week > DESIGN_WEEKS ? Phase.BUILD : Phase.DESIGN
	const status = statusFor(project, phase)
	if (status === PhaseStatus.in_review) return "This week is in review. Unsubmit it to delete its reels."
	if (status === PhaseStatus.approved || status === PhaseStatus.rejected)
		return "This week has been reviewed, so its reels stay as the record."
	if (week && !(await isWeekOpen(userId, projectId, week))) return "This week has passed, so its reels stay."
	return null
}

/** The reel checkpoints this maker deleted and has not re-recorded yet. */
export async function getOwedReelKeys(userId: string): Promise<string[]> {
	const deleted = await db.orm.public.Post.where({ status: PostStatus.REMOVED, userId })
		.where(post => and(post.checkpointKey.isNotNull(), post.deletedAt.isNotNull()))
		.select("checkpointKey", "themeProjectId")
		.all()
	const projectByKey = new Map<string, string | null>()
	for (const p of deleted)
		if (p.checkpointKey && REDOABLE.test(p.checkpointKey)) projectByKey.set(p.checkpointKey, p.themeProjectId)
	if (projectByKey.size === 0) return []

	// A wiped project's reels are owed to nobody: holding the trail for one would ask for a reel of work that no longer exists.
	const projectIds = [...new Set([...projectByKey.values()].filter(id => id !== null))]
	const standing = await db.orm.public.ThemeProject.where({ deletedAt: null, userId })
		.where(project => project.id.in(projectIds))
		.select("id")
		.all()
	const standingIds = new Set(standing.map(project => project.id))

	const live = await db.orm.public.Post.where({ deletedAt: null, userId })
		.where(post => post.checkpointKey.in([...projectByKey.keys()]))
		.select("checkpointKey")
		.all()
	for (const p of live) if (p.checkpointKey) projectByKey.delete(p.checkpointKey)

	const owed: string[] = []
	// Only a reel that can still be re-recorded holds anything up.
	for (const [key, projectId] of projectByKey)
		if (projectId && standingIds.has(projectId) && (await reelLockReason(userId, projectId, key)) === null)
			owed.push(key)

	return owed.toSorted()
}

/**
 * The object key of a build's demo video as the older hand-ins left it: the newest published closing reel posted under this project's build key, or null when there is none.
 *
 * Builds now attach their demo video to the hand-in itself (`PhaseSubmission.demoVideoKey`), so this is only the fallback for rows written before that – the unified row writer and the backfill that copies these keys onto their submissions. Only a published reel counts: a hidden or removed one is no longer evidence anyone can open, however live its bytes still are.
 */
export async function buildDemoObjectKey(
	client: DbOrTx,
	userId: string,
	themeProjectId: string,
	theme: Theme,
): Promise<string | null> {
	const reel = await client.orm.public.Post.where({
		checkpointKey: submissionReelKey(themeProjectId, theme, Phase.BUILD),
		deletedAt: null,
		status: PostStatus.PUBLISHED,
		userId,
	})
		.orderBy(post => post.createdAt.desc())
		.select("objectKey")
		.first()
	return reel?.objectKey ?? null
}

/**
 * Refuse posting a different reel while a deleted one is still owed. `checkpointKey` is the reel being posted: re-recording the owed one is the way out, so that one goes through. Journaling and submitting no longer consult this at all.
 */
export async function assertNoOwedReel(userId: string, checkpointKey?: string | null): Promise<void> {
	const owed = await getOwedReelKeys(userId)
	if (owed.length === 0) return
	if (checkpointKey && owed.includes(checkpointKey)) return
	const [first] = owed
	if (first === undefined) return
	throw new HttpError(
		"REEL_OWED",
		`Re-record ${reelNameForKey(first)} first. You deleted it, and the rest of the map waits until it is back.`,
	)
}
