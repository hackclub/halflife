import { rateLimitedInMemory } from "@/lib/api"
import { type AuditInput, logAudit, logAuditTx } from "@/lib/audit"
import { PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import db, { type DbOrTx } from "@/lib/prisma8"
import { isPhaseDecided } from "@/lib/program"
import type { RpcGate } from "@/lib/rpc/server"

/**
 * The guards every maker-and-reviewer router was re-writing per procedure: the phase lock pair, the owned-project lookup, the in-memory rate limit, and the reviewable-ship lookup. One spelling each, so a change to what "locked" or "yours" means lands in one place instead of a dozen copies drifting apart.
 */

/** The row, or the not-found refusal: the guard half the routers were writing after every lookup. */
export function mustFound<T>(row: T | null | undefined, message: string): T {
	if (!row) throw new HttpError("NOT_FOUND", message)
	return row
}

/** Refuse while the phase is in review or already decided. `undefined` (a row that vanished between reads) passes: the caller's own not-found handling owns that case. */
export function assertPhaseEditable(
	status: PhaseStatus | undefined,
	inReviewMessage: string,
	decidedMessage: string,
): void {
	if (status === PhaseStatus.in_review) throw new HttpError("PHASE_LOCKED", inReviewMessage)
	if (status && isPhaseDecided(status)) throw new HttpError("PHASE_LOCKED", decidedMessage)
}

/** The audit fields a gate supplies itself: every router audit names the caller the same way. */
type GateAuditInput = Omit<AuditInput, "actorEmail" | "actorId">

/** `logAudit` for the caller on this request, actor fields filled from the gate. */
export function logGateAudit(gate: RpcGate, input: GateAuditInput): Promise<void> {
	return logAudit({ ...input, actorEmail: gate.user.email, actorId: gate.user.id })
}

/** `logAuditTx` for the caller on this request, actor fields filled from the gate. */
export function logGateAuditTx(
	tx: DbOrTx,
	gate: RpcGate,
	input: GateAuditInput & { ip?: string | null; userAgent?: string | null },
): Promise<void> {
	return logAuditTx(tx, { ...input, actorEmail: gate.user.email, actorId: gate.user.id })
}

/**
 * A caller's own live project, as a query to finish: nobody else's project id resolves, which is what makes another maker's id read as not found.
 *
 * Takes the client so a transaction can re-read through it under the caller's lock (the BOM writes) as well as the default db.
 */
export function ownProjectQuery(client: DbOrTx, userId: string, id: string) {
	return client.orm.public.ThemeProject.where({ deletedAt: null, id, userId })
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
