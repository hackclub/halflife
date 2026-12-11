import { and } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { z } from "zod"
import { bomData, bomLockReason, listBom, MAX_BOM_ITEMS, syncBomToAirtable } from "@/lib/bom"
import { readRepoBom } from "@/lib/bom-import"
import { lockUserCredit } from "@/lib/currency"
import type { PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { dollars, round2 } from "@/lib/money"
import db from "@/lib/prisma8"
import { assertDesignOpen, getSubmissionAccess, SUBMISSIONS_CLOSED_MESSAGE } from "@/lib/program"
import { scheduleRepoSync } from "@/lib/repo-sync"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { cuid } from "@/lib/schemas/common"
import { bomExtrasSchema, bomImportSchema, bomItemSchema, bomItemUpdateSchema } from "@/lib/schemas/project"

/**
 * The maker's parts list: reading it, editing lines and tax/shipping, and importing it from the repo's CSV.
 *
 * Every write carries the same guards the routes did – submissions open, design deadline not passed, phase not frozen – and re-reads the phase inside the transaction under the credit lock, so a decision landing mid-write cannot be edited under. Maker BOM writes record no audit, as they never did; the admin sync/undo pair (which audits snapshots, in `routers/admin.ts`) is a different operation on the same list, not this one with a flag.
 *
 * Item dates leave as ISO strings, as they did over JSON; the editor's schema coerce-dates them back. The import is one procedure with the `apply` flag, as the route was one route with two acts: previewing stays behind the write gate, and applying re-reads the repo CSV server-side rather than trusting anything the client sent.
 */

type BomWireItem = Awaited<ReturnType<typeof listBom>>[number]

function wireBom(items: BomWireItem[]): (Omit<BomWireItem, "updatedAt"> & { updatedAt: string })[] {
	return items.map(item => ({ ...item, updatedAt: item.updatedAt.toISOString() }))
}

function ownProject(userId: string, id: string) {
	return db.orm.public.ThemeProject.where({ deletedAt: null, id, userId })
		.select("bomTaxShippingUsd", "buildStatus", "designStatus", "id")
		.first()
}

/** Submissions open, design deadline ahead, phase not frozen – the three gates every BOM write shares. */
async function assertBomOpen(
	userId: string,
	id: string,
	project: { buildStatus: PhaseStatus; designStatus: PhaseStatus },
): Promise<void> {
	const access = await getSubmissionAccess(userId, id)
	if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
	await assertDesignOpen()
	const locked = bomLockReason(project)
	if (locked) throw new HttpError("PHASE_LOCKED", locked)
}

/**
 * The line, only if it belongs to one of the caller's projects – looked up through the project so someone else's item id reads as not found.
 */
async function guardBomItem(userId: string, id: string, itemId: string) {
	const item = await db.orm.public.BomItem.where({ id: itemId, themeProjectId: id })
		.where(bomItem => bomItem.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.select("id")
		.include("themeProject", project => project.select("buildStatus", "designStatus"))
		.first()
	if (!item?.themeProject) throw new HttpError("NOT_FOUND", "Part not found")

	await assertBomOpen(userId, id, item.themeProject)
	return item
}

async function assertBomWritable(userId: string, id: string) {
	const project = await ownProject(userId, id)
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	await assertBomOpen(userId, id, project)
	return project
}

function afterBomWrite(id: string, gateUser: { email: string; id: string }): void {
	after(() => scheduleRepoSync(id))
	after(() => syncBomToAirtable(id, gateUser))
}

const bomId = z.object({ id: cuid }).strict()

export const projectBomRouter = {
	/** Add a line to the end of the list. */
	addBomItem: writeProcedure.input(bomItemSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { id, ...data } = input
		await assertBomWritable(context.gate.user.id, id)

		await db.transaction(async tx => {
			await lockUserCredit(tx, context.gate.user.id)
			const fresh = await tx.orm.public.ThemeProject.whereUnique({ id }).select("buildStatus", "designStatus").first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
			const freshLock = bomLockReason(fresh)
			if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

			const last = await tx.orm.public.BomItem.where({ themeProjectId: id }).aggregate(a => ({
				count: a.count(),
				sortOrder: a.max("sortOrder"),
			}))
			if (last.count >= MAX_BOM_ITEMS)
				throw new HttpError("VALIDATION_FAILED", `A parts list can have at most ${MAX_BOM_ITEMS} lines`)

			await tx.orm.public.BomItem.create({
				name: data.name,
				quantity: data.quantity,
				sortOrder: (last.sortOrder ?? -1) + 1,
				themeProjectId: id,
				unitCostUsd: data.unitCostUsd,
				...bomData(data),
			})
		})

		afterBomWrite(id, context.gate.user)
		return { items: wireBom(await listBom(id)) }
	}),

	/** Remove a line from the list. */
	deleteBomItem: writeProcedure
		.input(z.object({ id: cuid, itemId: cuid }).strict())
		.handler(async ({ context, input }) => {
			await guardBomItem(context.gate.user.id, input.id, input.itemId)

			await db.transaction(async tx => {
				await lockUserCredit(tx, context.gate.user.id)
				const fresh = await tx.orm.public.ThemeProject.where({
					deletedAt: null,
					id: input.id,
					userId: context.gate.user.id,
				})
					.select("buildStatus", "designStatus")
					.first()
				if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
				const freshLock = bomLockReason(fresh)
				if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

				const removed = await tx.orm.public.BomItem.where({ id: input.itemId, themeProjectId: input.id })
					.where(item =>
						item.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id))),
					)
					.deleteAndCount()
				if (removed !== 1) throw new HttpError("NOT_FOUND", "Part not found")
			})
			afterBomWrite(input.id, context.gate.user)
			return { items: wireBom(await listBom(input.id)) }
		}),

	/** The parts list as the submit sheet reads it to price the hand-in. */
	getBom: sessionProcedure.input(bomId).handler(async ({ context, input }) => {
		const project = await ownProject(context.gate.user.id, input.id)
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		return {
			items: wireBom(await listBom(project.id)),
			locked: bomLockReason(project),
			taxShippingUsd: project.bomTaxShippingUsd ?? 0,
		}
	}),

	/**
	 * Import a project's parts list from the `bom*.csv` already in its repo.
	 *
	 * One procedure, two acts, as the route was: without `apply` it only reads and answers with what it found (the preview, allowed while the list is locked because looking writes nothing); with `apply` it carries the same guards every other parts write does. The CSV is re-read on apply rather than trusting the preview – the bytes parsed are always the ones in the repo at the moment of the write.
	 */
	importBomFromRepo: writeProcedure.input(bomImportSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const { apply, id, replace } = input

		const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id, userId: context.gate.user.id })
			.select("buildStatus", "designStatus", "githubRepo", "id")
			.first()
		if (!project) throw new HttpError("NOT_FOUND", "Project not found")

		const { count: existing } = await db.orm.public.BomItem.where({ themeProjectId: id }).aggregate(a => ({
			count: a.count(),
		}))
		const limit = replace ? MAX_BOM_ITEMS : Math.max(0, MAX_BOM_ITEMS - existing)

		if (!apply) {
			const result = await readRepoBom(project.githubRepo, limit)
			if ("error" in result) throw new HttpError("UNPROCESSABLE", result.error)
			return { ...result, applied: false, existing, replace }
		}

		const access = await getSubmissionAccess(context.gate.user.id, id)
		if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
		await assertDesignOpen()
		const locked = bomLockReason(project)
		if (locked) throw new HttpError("PHASE_LOCKED", locked)

		const result = await readRepoBom(project.githubRepo, limit)
		if ("error" in result) throw new HttpError("UNPROCESSABLE", result.error)
		if (result.lines.length === 0)
			throw new HttpError("UNPROCESSABLE", `No parts with a name were found in ${result.path}.`)

		await db.transaction(async tx => {
			await lockUserCredit(tx, context.gate.user.id)
			const fresh = await tx.orm.public.ThemeProject.whereUnique({ id }).select("buildStatus", "designStatus").first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
			const freshLock = bomLockReason(fresh)
			if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

			const { count } = replace
				? { count: 0 }
				: await tx.orm.public.BomItem.where({ themeProjectId: id }).aggregate(a => ({ count: a.count() }))
			if (count + result.lines.length > MAX_BOM_ITEMS)
				throw new HttpError("VALIDATION_FAILED", `A parts list can have at most ${MAX_BOM_ITEMS} lines`)
			const last = replace
				? null
				: await tx.orm.public.BomItem.where({ themeProjectId: id }).aggregate(a => ({
						sortOrder: a.max("sortOrder"),
					}))
			const base = replace ? 0 : (last?.sortOrder ?? -1) + 1

			if (replace) await tx.orm.public.BomItem.where({ themeProjectId: id }).deleteAndCount()
			await tx.orm.public.BomItem.createAll(
				result.lines.map((line, i) => ({
					link: line.link || null,
					name: sanitize(line.name),
					purpose: sanitizeOptional(line.purpose),
					quantity: line.quantity,
					sortOrder: base + i,
					themeProjectId: id,
					unitCostUsd: round2(line.unitCostUsd),
					vendor: sanitizeOptional(line.vendor),
				})),
			)
		})

		afterBomWrite(id, context.gate.user)

		return {
			imported: result.lines.length,
			items: wireBom(await listBom(id)),
			path: result.path,
			replaced: replace,
			skipped: result.skipped,
		}
	}),

	/**
	 * Set the order's tax and shipping total. It is a field on the project rather than a line in the list, which is what keeps it from being removed: there is no row to delete, only an amount to set.
	 */
	setBomTaxShipping: writeProcedure.input(bomExtrasSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		await assertBomWritable(context.gate.user.id, input.id)

		const updated = await db.transaction(async tx => {
			await lockUserCredit(tx, context.gate.user.id)
			const fresh = await tx.orm.public.ThemeProject.where({
				deletedAt: null,
				id: input.id,
				userId: context.gate.user.id,
			})
				.select("buildStatus", "designStatus")
				.first()
			if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
			const freshLock = bomLockReason(fresh)
			if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

			const claimed = await tx.orm.public.ThemeProject.where({
				deletedAt: null,
				id: input.id,
				userId: context.gate.user.id,
			}).updateAndCount({
				bomTaxShippingUsd: dollars(input.taxShippingUsd),
			})
			if (claimed !== 1) throw new HttpError("NOT_FOUND", "Project not found")

			const row = await tx.orm.public.ThemeProject.whereUnique({ id: input.id }).select("bomTaxShippingUsd").first()
			if (!row) throw new HttpError("NOT_FOUND", "Project not found")
			return row
		})

		afterBomWrite(input.id, context.gate.user)
		return { taxShippingUsd: updated.bomTaxShippingUsd ?? 0 }
	}),

	/** Edit one line of the list. */
	updateBomItem: writeProcedure
		.input(bomItemUpdateSchema.extend({ id: cuid, itemId: cuid }))
		.handler(async ({ context, input }) => {
			const { id, itemId, ...data } = input
			if (Object.keys(data).length === 0) throw new HttpError("VALIDATION_FAILED", "Nothing to change")

			await guardBomItem(context.gate.user.id, id, itemId)

			await db.transaction(async tx => {
				await lockUserCredit(tx, context.gate.user.id)
				const fresh = await tx.orm.public.ThemeProject.where({ deletedAt: null, id, userId: context.gate.user.id })
					.select("buildStatus", "designStatus")
					.first()
				if (!fresh) throw new HttpError("NOT_FOUND", "Project not found")
				const freshLock = bomLockReason(fresh)
				if (freshLock) throw new HttpError("PHASE_LOCKED", freshLock)

				const changed = await tx.orm.public.BomItem.where({ id: itemId, themeProjectId: id })
					.where(item =>
						item.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id))),
					)
					.updateAndCount(bomData(data))
				if (changed !== 1) throw new HttpError("NOT_FOUND", "Part not found")
			})
			afterBomWrite(id, context.gate.user)
			return { items: wireBom(await listBom(id)) }
		}),
}
