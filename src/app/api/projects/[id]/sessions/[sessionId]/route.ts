import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { recomputeActiveDays, recomputeWeek } from "@/lib/analytics"
import { fail, ok } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { scheduledWeekFor } from "@/lib/config/program"
import { Phase, PhaseStatus, type Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { type AuthedContext, withWriteSession } from "@/lib/guards"
import { EDITABLE_PHASE_STATUSES, statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import {
	getSubmissionAccess,
	isPhaseDecided,
	isWeekOpen,
	SUBMISSIONS_CLOSED_MESSAGE,
	WEEK_CLOSED_MESSAGE,
} from "@/lib/program"
import { scheduleRepoSync } from "@/lib/repo-sync"
import { recomputeStreak } from "@/lib/streak"
import { formatDbTimestamp } from "@/lib/time"

interface Params {
	params: Promise<{ id: string; sessionId: string }>
}

/**
 * Deleting an entry stays REST for now: it has no browser caller (the trail refreshes entries server-side), so there is no typed call to gain yet. Editing is the `projects.updateSession` RPC procedure.
 */

function loadOwned(userId: string, projectId: string, sessionId: string) {
	return db.orm.public.WorkSession.where({ deletedAt: null, id: sessionId, themeProjectId: projectId })
		.where(session => session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.include("themeProject", project => project.select("buildStatus", "designStatus", "theme"))
		.first()
}

/** A passed week's entries are the record it is judged on, so they stay put. */
function weekOpenFor(userId: string, projectId: string, session: { phase: Phase; themeProject: { theme: Theme } }) {
	return isWeekOpen(userId, projectId, scheduledWeekFor(session.themeProject.theme, session.phase))
}

export const DELETE = withWriteSession(async (_req: Request, { params, gate }: Params & AuthedContext) => {
	const { id, sessionId } = await params

	const loadedDelete = await loadOwned(gate.user.id, id, sessionId)
	if (!loadedDelete?.themeProject) return fail("NOT_FOUND", "Session not found")
	const session = { ...loadedDelete, themeProject: loadedDelete.themeProject }

	const access = await getSubmissionAccess(gate.user.id, id)
	if (!access.open) return fail("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)

	if (session.hoursApproved !== null)
		return fail("PHASE_LOCKED", "This entry has been reviewed and can no longer be deleted")
	// Deleting an entry is a correction to the record, so it freezes with the phase: while a reviewer is reading the week, its evidence has to sit still, exactly as editing it does.
	const phaseStatus = statusFor(session.themeProject, session.phase)
	if (phaseStatus === PhaseStatus.in_review)
		return fail("PHASE_LOCKED", "This week is in review, so unsubmit it before deleting its entries")
	// Once the week is decided its entries are final, exactly as editing is.
	if (isPhaseDecided(phaseStatus))
		return fail("PHASE_LOCKED", "This week has been submitted and decided, so its entries are final")
	if (!(await weekOpenFor(gate.user.id, id, session))) return fail("WEEK_CLOSED", WEEK_CLOSED_MESSAGE)

	// Deleting the only session on a day removes that day from the run, so the streak has to be recomputed with it. PATCH does not, because it cannot change `effectiveDate` – the set of journalled days is the same after it.
	await db.transaction(async tx => {
		// Conditional on the phase still being editable and the entry still unreviewed: a submit or a review that commits between the checks above and this write makes it match nothing, and the entry stays.
		const deleted = await tx.orm.public.WorkSession.where({ deletedAt: null, id: sessionId, themeProjectId: id })
			.where(row => row.hoursApproved.isNull())
			.where(row =>
				or(
					and(
						row.phase.eq(Phase.DESIGN),
						row.themeProject.some(project => project.designStatus.in(EDITABLE_PHASE_STATUSES)),
					),
					and(
						row.phase.eq(Phase.BUILD),
						row.themeProject.some(project => project.buildStatus.in(EDITABLE_PHASE_STATUSES)),
					),
				),
			)
			.updateAndCount({ deletedAt: formatDbTimestamp(new Date()) })
		if (deleted !== 1) throw new HttpError("PHASE_LOCKED", "This week moved while its entry was being deleted")
		await recomputeStreak(tx, gate.user.id)
	})

	await logAudit({
		action: AuditAction.USER_DELETE_SESSION,
		actorEmail: gate.user.email,
		actorId: gate.user.id,
		metadata: { hoursClaimed: session.hoursClaimed, themeProjectId: id },
		targetId: sessionId,
		targetType: "WorkSession",
	})

	await recomputeWeek(gate.user.id, session.weekNumber)
	await recomputeActiveDays(gate.user.id)

	after(() => scheduleRepoSync(id))

	return ok({ ok: true })
})
