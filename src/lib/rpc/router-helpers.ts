import { rateLimitedInMemory } from "@/lib/api"
import { PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import { isPhaseDecided } from "@/lib/program"

/**
 * The guards every maker-and-reviewer router was re-writing per procedure: the phase lock pair, the owned-project lookup, the in-memory rate limit, and the reviewable-ship lookup. One spelling each, so a change to what "locked" or "yours" means lands in one place instead of a dozen copies drifting apart.
 */

/** Refuse while the phase is in review or already decided. `undefined` (a row that vanished between reads) passes: the caller's own not-found handling owns that case. */
export function assertPhaseEditable(
	status: PhaseStatus | undefined,
	inReviewMessage: string,
	decidedMessage: string,
): void {
	if (status === PhaseStatus.in_review) throw new HttpError("PHASE_LOCKED", inReviewMessage)
	if (status && isPhaseDecided(status)) throw new HttpError("PHASE_LOCKED", decidedMessage)
}

/** A caller's own live project, as a query to finish: nobody else's project id resolves, which is what makes another maker's id read as not found. */
export function ownProjectQuery(userId: string, id: string) {
	return db.orm.public.ThemeProject.where({ deletedAt: null, id, userId })
}

/** The in-memory limiter's refusal, in the one shape every rate-limited procedure throws. Defaults are the limiter's own (ten a minute). */
export function assertNotRateLimited(
	key: string,
	message = "Slow down. Try again in a moment",
	max?: number,
	windowMs?: number,
): void {
	if (rateLimitedInMemory(key, max, windowMs)) throw new HttpError("RATE_LIMITED", message)
}

/**
 * The project behind a ship a reviewer may act on: live, and not the viewer's own work.
 *
 * The same null the review screen gives a reviewer's own work, which does not confirm the ship exists.
 */
export async function loadReviewableProject(submissionId: string, viewerId: string) {
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.include("themeProject", proj => proj.select("deletedAt", "id", "userId"))
		.first()
	const project = submission?.themeProject
	if (!project || project.deletedAt || project.userId === viewerId) throw new HttpError("NOT_FOUND", "Ship not found")
	return project
}
