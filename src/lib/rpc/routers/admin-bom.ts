import { after } from "next/server"
import { AuditAction } from "@/lib/audit"
import { bomLockReason, listBom, MAX_BOM_ITEMS, syncBomToAirtable } from "@/lib/bom"
import { readRepoBom } from "@/lib/bom-import"
import {
	currentBomLines,
	latestBomEvent,
	readSyncMetadata,
	recordBomAudit,
	replaceBomLines,
	snapshotFromImport,
} from "@/lib/bom-sync"
import { bomUndoBlock } from "@/lib/bom-sync-model"
import type { PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { repoRefFromLink } from "@/lib/repo-ref"
import { scheduleRepoSync } from "@/lib/repo-sync"
import { mustFound } from "@/lib/rpc/router-helpers"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import { bomRepoSyncSchema, bomUndoSchema } from "@/lib/schemas/admin"
import { cuid, idInput } from "@/lib/schemas/common"
import { parseDbTimestamp } from "@/lib/time"

const manageProgram = writePermissionProcedure(Permission.MANAGE_PROGRAM)

/** The project fields a parts-list decision reads, or null when there is no such project. */
function projectFor(id: string): Promise<{
	buildStatus: PhaseStatus
	designStatus: PhaseStatus
	githubRepo: string | null
	id: string
} | null> {
	return db.orm.public.ThemeProject.where({ deletedAt: null, id })
		.select("buildStatus", "designStatus", "githubRepo", "id")
		.first()
}

/**
 * The staff side of a project's parts list: its state, a sync from the repo, and putting a sync back.
 *
 * Deliberately separate from the maker's import (`project-bom.ts`): guards, ownership scope and audit behaviour all differ – the admin sync always replaces and writes the snapshot row that makes undo possible, inside the same transaction.
 */
export const adminBomRouter = {
	/** A project's parts-list state as an admin sees it: repo support, lock, and whether the last sync can be put back. */
	bomState: permissionProcedure(Permission.MANAGE_PROGRAM)
		.input(idInput)
		.handler(async ({ input }) => {
			const project = mustFound(await projectFor(input.id), "Project not found")

			const latest = await latestBomEvent(db, input.id)
			const current = await currentBomLines(db, input.id)
			const lock = bomLockReason(project)

			const sync = latest?.action === AuditAction.ADMIN_SYNC_BOM ? readSyncMetadata(latest.metadata) : null
			const lastSync =
				latest?.action === AuditAction.ADMIN_SYNC_BOM
					? {
							count: sync?.after.lines.length ?? null,
							createdAt: parseDbTimestamp(latest.createdAt).toISOString(),
							id: latest.id,
							path: sync?.path ?? null,
							undoBlock: bomUndoBlock({
								current,
								latest,
								lock,
								requestedId: latest.id,
								synced: sync?.after.lines ?? null,
							}),
						}
					: null

			return {
				count: current.length,
				githubRepo: project.githubRepo,
				lastSync,
				locked: lock,
				repoSupported: repoRefFromLink(project.githubRepo) !== null,
			}
		}),

	/**
	 * Replace a project's parts list with the `bom*.csv` in its repo, writing the snapshot audit row in the same transaction so the row exists exactly when the change does.
	 */
	syncBomFromRepo: manageProgram.input(bomRepoSyncSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const project = mustFound(await projectFor(input.id), "Project not found")

		const lock = bomLockReason(project)
		const result = await readRepoBom(project.githubRepo, MAX_BOM_ITEMS)
		if ("error" in result) throw new HttpError("UNPROCESSABLE", result.error)

		if (!input.apply)
			return {
				applied: false,
				existing: (await currentBomLines(db, input.id)).length,
				lines: result.lines.map(snapshotFromImport),
				locked: lock,
				path: result.path,
				skipped: result.skipped,
			}

		if (lock) throw new HttpError("PHASE_LOCKED", lock)
		if (result.lines.length === 0)
			throw new HttpError("UNPROCESSABLE", `No parts with a name were found in ${result.path}.`)

		const lines = result.lines.map(snapshotFromImport)
		const auditId = await db.transaction(async tx => {
			const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: input.id })
				.select("buildStatus", "designStatus")
				.first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
			const freshLock = bomLockReason(fresh)
			if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

			const before = await currentBomLines(tx, input.id)
			await replaceBomLines(tx, input.id, lines)
			return recordBomAudit(tx, {
				action: AuditAction.ADMIN_SYNC_BOM,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: {
					after: { lines },
					before: { lines: before },
					path: result.path,
					skipped: result.skipped.length,
				},
				themeProjectId: input.id,
			})
		})

		after(() => scheduleRepoSync(input.id))
		after(() => syncBomToAirtable(input.id, context.gate.user))

		return {
			auditId,
			imported: lines.length,
			items: (await listBom(input.id)).map(item => ({ ...item, updatedAt: item.updatedAt.toISOString() })),
			path: result.path,
			skipped: result.skipped,
		}
	}),

	/**
	 * Put back the parts list an admin's repo sync replaced. Refused unless the sync is still the newest parts-list event and the list still holds what the sync wrote.
	 */
	undoBomSync: manageProgram.input(bomUndoSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		mustFound(
			await db.orm.public.ThemeProject.where({ deletedAt: null, id: input.id }).select("id").first(),
			"Project not found",
		)

		const restored = await db.transaction(async tx => {
			const fresh = await tx.orm.public.ThemeProject.whereUnique({ id: input.id })
				.select("buildStatus", "designStatus")
				.first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")

			const latest = await latestBomEvent(tx, input.id)
			const current = await currentBomLines(tx, input.id)
			const sync = latest?.action === AuditAction.ADMIN_SYNC_BOM ? readSyncMetadata(latest.metadata) : null

			const block = bomUndoBlock({
				current,
				latest,
				lock: bomLockReason(fresh),
				requestedId: input.auditId,
				synced: sync?.after.lines ?? null,
			})
			if (block || !sync)
				throw new HttpError("CONFLICT", block ?? "That sync cannot be read back, so it cannot be undone")

			await replaceBomLines(tx, input.id, sync.before.lines)
			const auditId = await recordBomAudit(tx, {
				action: AuditAction.ADMIN_UNDO_BOM_SYNC,
				actorEmail: context.gate.user.email,
				actorId: context.gate.user.id,
				metadata: {
					after: { lines: sync.before.lines },
					before: { lines: current },
					undoes: input.auditId,
				},
				themeProjectId: input.id,
			})
			return { auditId, count: sync.before.lines.length }
		})

		after(() => scheduleRepoSync(input.id))
		after(() => syncBomToAirtable(input.id, context.gate.user))

		return { auditId: restored.auditId, restored: restored.count, undid: input.auditId }
	}),
}
