import { and } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { fail, ok, parseBody } from "@/lib/api"
import { bomData, bomLockReason, listBom, syncBomToAirtable } from "@/lib/bom"
import { lockUserCredit } from "@/lib/currency"
import { HttpError } from "@/lib/errors"
import { type AuthedContext, withWriteSession } from "@/lib/guards"
import db from "@/lib/prisma8"
import { assertDesignOpen, getSubmissionAccess, SUBMISSIONS_CLOSED_MESSAGE } from "@/lib/program"
import { scheduleRepoSync } from "@/lib/repo-sync"
import { bomItemUpdateSchema } from "@/lib/schemas/project"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string; itemId: string }>
}

/**
 * The line, only if it belongs to one of the caller's projects – looked up through the project so someone else's item id reads as not found.
 */
async function guard(userId: string, id: string, itemId: string) {
	const item = await db.orm.public.BomItem.where({ id: itemId, themeProjectId: id })
		.where(bomItem => bomItem.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.select("id")
		.include("themeProject", project => project.select("buildStatus", "designStatus"))
		.first()
	if (!item) return { error: fail("NOT_FOUND", "Part not found") }
	if (!item.themeProject) return { error: fail("NOT_FOUND", "Part not found") }

	const access = await getSubmissionAccess(userId, id)
	if (!access.open) return { error: fail("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE) }
	// A parts list is the design's: once the design deadline has passed, no one can change a line, admins included.
	await assertDesignOpen()
	const locked = bomLockReason(item.themeProject)
	if (locked) return { error: fail("PHASE_LOCKED", locked) }
	return { item }
}

export const PATCH = withWriteSession(async (req: Request, { params, gate }: Params & AuthedContext) => {
	const { id, itemId } = await params

	const parsed = await parseBody(req, bomItemUpdateSchema)
	if (parsed.error) return parsed.error

	// A patch with no fields in it has nothing to write, and an update with nothing in it is not something the database can apply.
	if (Object.keys(parsed.data).length === 0) return fail("VALIDATION_FAILED", "Nothing to change")

	const g = await guard(gate.user.id, id, itemId)
	if (g.error) return g.error

	await db.transaction(async tx => {
		await lockUserCredit(tx, gate.user.id)
		// Re-read inside the transaction the write happens in, as POST /bom does: a decision landing between the check above and the edit would change a list that is supposed to be final.
		const fresh = await tx.orm.public.ThemeProject.where({ deletedAt: null, id, userId: gate.user.id })
			.select("buildStatus", "designStatus")
			.first()
		if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
		const freshLock = bomLockReason(fresh)
		if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

		// Conditional on the line still being the caller's, so a line deleted or moved in the meantime is not written.
		const changed = await tx.orm.public.BomItem.where({ id: itemId, themeProjectId: id })
			.where(item =>
				item.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(gate.user.id))),
			)
			.updateAndCount(bomData(parsed.data))
		if (changed !== 1) throw new HttpError("NOT_FOUND", "Part not found")
	})
	after(() => scheduleRepoSync(id))
	after(() => syncBomToAirtable(id, gate.user))
	return ok({ items: await listBom(id) })
})

export const DELETE = withWriteSession(async (_req: Request, { params, gate }: Params & AuthedContext) => {
	const { id, itemId } = await params

	const g = await guard(gate.user.id, id, itemId)
	if (g.error) return g.error

	await db.transaction(async tx => {
		await lockUserCredit(tx, gate.user.id)
		// Re-read inside the transaction the write happens in, as POST /bom does: a decision landing between the check above and the delete would empty a list that is supposed to be final.
		const fresh = await tx.orm.public.ThemeProject.where({ deletedAt: null, id, userId: gate.user.id })
			.select("buildStatus", "designStatus")
			.first()
		if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
		const freshLock = bomLockReason(fresh)
		if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

		const removed = await tx.orm.public.BomItem.where({ id: itemId, themeProjectId: id })
			.where(item =>
				item.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(gate.user.id))),
			)
			.deleteAndCount()
		if (removed !== 1) throw new HttpError("NOT_FOUND", "Part not found")
	})
	after(() => scheduleRepoSync(id))
	after(() => syncBomToAirtable(id, gate.user))
	return ok({ items: await listBom(id) })
})
