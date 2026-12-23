import { mcp } from "@orpc/mcp"
import { or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { syncSubmissionToYsws } from "@/lib/airtable/sync"
import { markSubmission } from "@/lib/analytics"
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
import { Phase, PhaseStatus, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { ISSUED_CARD_STATUSES } from "@/lib/funding-state"
import { sendLegacyShopDms, sendLegacyShopTest } from "@/lib/legacy-shop-dm"
import { assertNotOwn } from "@/lib/own-work"
import { Permission } from "@/lib/permissions"
import { statusFor } from "@/lib/phase"
import { updatePrinterAwardStatus } from "@/lib/printer"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { closeOnDay, getProgramSettings } from "@/lib/program"
import { starterProblem } from "@/lib/project-starter"
import { repoRefFromLink } from "@/lib/repo-ref"
import { scheduleRepoSync } from "@/lib/repo-sync"
import { assertNotRateLimited, logGateAudit, mustFound } from "@/lib/rpc/router-helpers"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import {
	bomRepoSyncSchema,
	bomUndoSchema,
	extraSubmissionSchema,
	fundingDeclinedSchema,
	legacyShopDmSendSchema,
	legacyShopDmTestSchema,
	phaseReasonSchema,
	printerAwardUpdateSchema,
	projectExtensionSchema,
} from "@/lib/schemas/admin"
import { cuid, idInput, phaseBodySchema } from "@/lib/schemas/common"
import { trackSideEffect } from "@/lib/side-effects"
import { submitPhase, withdrawFromReview } from "@/lib/submissions"
import { propagateSubmission } from "@/lib/submit-effects"
import { calendarDay, formatDbTimestamp, parseCalendarDay, parseDbTimestamp } from "@/lib/time"
import { isTruthy } from "@/lib/truthy"
import { propagateWithdrawal } from "@/lib/withdraw-effects"

/**
 * The remaining admin operations: theme-project overrides of timing and hand-in, printer awards, the legacy-order DMs, and the admin BOM sync/undo pair.
 *
 * The admin BOM sync is deliberately separate from the maker's import (`project-bom.ts`): guards, ownership scope and audit behaviour all differ – the admin sync always replaces and writes the snapshot row that makes undo possible, inside the same transaction.
 */

const manageProgram = writePermissionProcedure(Permission.MANAGE_PROGRAM)
const overrideDecisions = writePermissionProcedure(Permission.OVERRIDE_DECISIONS)
const fulfillOrders = writePermissionProcedure(Permission.FULFILL_ORDERS)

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
 * Why a design's funding choice can no longer change, or null when it still can: the money has already gone out. A card grant that is live, in flight, issued or returned, a top-up HCB answered for (its sent stamp, or only its transaction id when that write failed), and a live CSV export row all mean the project has been paid or claimed for payment, on the same marks the grant batch and the un-approval path read.
 */
async function fundingIssuedReason(themeProjectId: string): Promise<string | null> {
	const message = "Funding has already been issued for this design, so whether it was declined can no longer change"
	const issuedCard = await db.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId })
		.where(card => card.status.in([...ISSUED_CARD_STATUSES]))
		.select("id")
		.first()
	if (issuedCard) return message
	const sentTopUp = await db.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
		.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
		.select("id")
		.first()
	if (sentTopUp) return message
	const exported = await db.orm.public.HcbCardGrantExportRow.where({ themeProjectId })
		.where(row => row.supersededAt.isNull())
		.select("id")
		.first()
	return exported ? message : null
}

export const adminOpsRouter = {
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
	 * An admin hands a phase in on a maker's behalf, past the programme's timing gates. The maker's own rules still hold; the hand-in is recorded under the admin's name, with the reason.
	 */
	forceSubmitPhase: overrideDecisions
		.input(phaseReasonSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = mustFound(
				await db.orm.public.ThemeProject.where({ deletedAt: null, id: input.id }).select("userId").first(),
				"Project not found",
			)
			if (project.userId === context.gate.user.id)
				throw new HttpError("FORBIDDEN", "You cannot force a hand-in on your own project")

			const submission = await submitPhase(
				project.userId,
				input.id,
				input.phase,
				null,
				[],
				null,
				false,
				false,
				false,
				{},
				{ force: true },
			)

			await markSubmission(project.userId)

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_FORCE_SUBMIT_PHASE,
				metadata: { ownerId: project.userId, phase: input.phase, reason: input.reason, submissionId: submission.id },
				targetId: input.id,
				targetType: "ThemeProject",
			})

			propagateSubmission(context.gate.user, project.userId, input.id, input.phase, submission.scheduledWeek)

			return { submission }
		}),

	/**
	 * An admin takes a submitted phase back out of review. The maker is not notified: the phase simply reads as draft (or needs changes) on their next visit.
	 */
	forceUnsubmitPhase: overrideDecisions
		.input(phaseReasonSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = mustFound(
				await db.orm.public.ThemeProject.where({ deletedAt: null, id: input.id }).select("userId").first(),
				"Project not found",
			)
			if (project.userId === context.gate.user.id)
				throw new HttpError("FORBIDDEN", "You cannot unsubmit your own project")

			const { userId } = await withdrawFromReview(input.id, input.phase)

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_UNSUBMIT_PHASE,
				metadata: { ownerId: userId, phase: input.phase, reason: input.reason },
				targetId: input.id,
				targetType: "ThemeProject",
			})

			propagateWithdrawal(context.gate.user, userId, input.id, input.phase)

			return { ok: true }
		}),

	/**
	 * Give a returned phase one more submission: its newest hand-in stops counting towards the limit, as an id in `UNCOUNTED_SUBMISSION_IDS` does. A design is also reopened past the design deadline until the end of `until` (a week from today by default) in the programme's timezone. The maker is not notified.
	 */
	giveExtraSubmission: overrideDecisions
		.meta(
			mcp.tool({
				annotations: { destructiveHint: false },
				description:
					"Give a project's returned phase (DESIGN or BUILD) one more submission, by project id. Its newest hand-in stops counting towards the submission limit. For a design, `until` (YYYY-MM-DD, programme timezone, default a week from today) is the last day it can be handed in again past the design deadline; a build takes no `until`. The maker is not notified.",
			}),
		)
		.input(extraSubmissionSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = mustFound(
				await db.orm.public.ThemeProject.where({ deletedAt: null, id: input.id })
					.select("buildStatus", "designStatus", "designReopenedUntil", "userId")
					.first(),
				"Project not found",
			)
			if (project.userId === context.gate.user.id)
				throw new HttpError("FORBIDDEN", "You cannot give your own project an extra submission")
			if (statusFor(project, input.phase) !== PhaseStatus.update_requested)
				throw new HttpError(
					"VALIDATION_FAILED",
					`This project's ${input.phase.toLowerCase()} is not returned, so there is no submission to give back. A rejected phase has to be reopened first`,
				)
			if (input.phase === Phase.BUILD && input.until)
				throw new HttpError("VALIDATION_FAILED", "A build has no deadline to reopen, so leave out `until`")

			const settings = await getProgramSettings()
			let reopenedUntil: Date | null = null
			if (input.phase === Phase.DESIGN) {
				const today = calendarDay(new Date(), settings.programTimezone)
				const day = input.until ?? calendarDay(new Date(Date.parse(`${today}T12:00:00Z`) + 7 * 86_400_000), "UTC")
				if (!parseCalendarDay(day)) throw new HttpError("VALIDATION_FAILED", "`until` is not a real day")
				if (day < today) throw new HttpError("VALIDATION_FAILED", "`until` is in the past")
				reopenedUntil = closeOnDay(day, settings.programTimezone)
			}

			const submission = await db.orm.public.PhaseSubmission.where({ phase: input.phase, themeProjectId: input.id })
				.orderBy([row => row.createdAt.desc(), row => row.id.desc()])
				.select("id", "uncounted")
				.first()
			if (!submission) throw new HttpError("VALIDATION_FAILED", "This phase has no hand-in to give back")
			if (submission.uncounted)
				throw new HttpError("CONFLICT", "This phase already has an extra submission the maker has not used yet")

			// Conditional on the flag just read, so two admins giving the same submission back cannot both log it.
			const changed = await db.orm.public.PhaseSubmission.where({ id: submission.id, uncounted: false }).updateAndCount(
				{
					uncounted: true,
				},
			)
			if (changed !== 1)
				throw new HttpError("CONFLICT", "This hand-in changed while it was being given back. Try again")
			if (reopenedUntil)
				await db.orm.public.ThemeProject.where({ id: input.id }).updateAndCount({
					designReopenedUntil: formatDbTimestamp(reopenedUntil),
				})

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_GIVE_EXTRA_SUBMISSION,
				metadata: {
					ownerId: project.userId,
					phase: input.phase,
					reason: input.reason,
					reopenedUntil: reopenedUntil?.toISOString() ?? null,
					reopenedUntilBefore: project.designReopenedUntil,
					submissionId: submission.id,
				},
				targetId: input.id,
				targetType: "ThemeProject",
			})

			return { reopenedUntil, submissionId: submission.id }
		}),

	/**
	 * Send one Slack DM to each picked buyer about their orders placed before the delivery choice existed. Each buyer is claimed in the database before Slack is called, so a buyer already messaged is reported as skipped rather than messaged again.
	 */
	sendLegacyDms: fulfillOrders.input(legacyShopDmSendSchema).handler(async ({ context, input }) => ({
		outcomes: await sendLegacyShopDms(input.userIds, context.gate.user.id),
	})),

	/**
	 * Send the legacy-order DM to one Slack ID as a test.
	 *
	 * Only to the caller's own linked Slack ID: FULFILL_ORDERS is the large, low-trust group, and a test that can
	 * address anyone is a bot that DMs arbitrary workspace members on repeat. Rate-limited per caller as well.
	 */
	sendLegacyDmTest: fulfillOrders.input(legacyShopDmTestSchema).handler(async ({ context, input }) => {
		assertNotRateLimited(`legacy-dm-test:${context.gate.user.id}`, "Slow down. Try again in a moment", 5, 60_000)

		const actor = await db.orm.public.User.whereUnique({ id: context.gate.user.id }).select("slackId").first()
		if (!actor?.slackId || actor.slackId !== input.slackId)
			throw new HttpError("FORBIDDEN", "A test DM can only go to your own linked Slack ID")

		return { result: await sendLegacyShopTest(input.slackId, context.gate.user.id) }
	}),

	/**
	 * Correct whether the maker declined parts funding on the project's newest design hand-in. Before that hand-in is decided the choice is the one the decision reads, so flipping it changes the grant an approval mints. Once funding has been issued it cannot change at all: the money is out, and the maker's choice is history.
	 */
	setDesignFundingDeclined: overrideDecisions
		.input(fundingDeclinedSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = mustFound(
				await db.orm.public.ThemeProject.where({ deletedAt: null, id: input.id }).select("userId").first(),
				"Project not found",
			)
			if (project.userId === context.gate.user.id)
				throw new HttpError("FORBIDDEN", "You cannot change the funding choice on your own project")

			const submission = await db.orm.public.PhaseSubmission.where({ phase: Phase.DESIGN, themeProjectId: input.id })
				.orderBy(row => row.createdAt.desc())
				.select("fundingDeclined", "id")
				.first()
			if (!submission)
				throw new HttpError(
					"VALIDATION_FAILED",
					"This project has no design hand-in yet, so there is no funding choice to change",
				)
			if (submission.fundingDeclined === input.fundingDeclined)
				throw new HttpError(
					"VALIDATION_FAILED",
					input.fundingDeclined
						? "This design hand-in already records funding as declined"
						: "This design hand-in already records funding as requested",
				)

			const issued = await fundingIssuedReason(input.id)
			if (issued) throw new HttpError("CONFLICT", issued)

			// Conditional on the value just read, so a second admin's flip in between makes this write match nothing and is refused rather than overwritten.
			const changed = await db.orm.public.PhaseSubmission.where({ id: submission.id })
				.where(row => row.fundingDeclined.eq(submission.fundingDeclined))
				.updateAndCount({ fundingDeclined: input.fundingDeclined })
			if (changed !== 1)
				throw new HttpError("CONFLICT", "This design hand-in changed while it was being updated. Try again")

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_SET_FUNDING_DECLINED,
				metadata: {
					after: input.fundingDeclined,
					before: submission.fundingDeclined,
					reason: input.reason,
					submissionId: submission.id,
				},
				targetId: input.id,
				targetType: "ThemeProject",
			})

			return { fundingDeclined: input.fundingDeclined, submissionId: submission.id }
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
	 * Replay a submission-row write that failed the first time, or refresh a row with the project as it stands now.
	 */
	syncThemeProjectToAirtable: manageProgram
		.input(phaseBodySchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const project = await db.orm.public.ThemeProject.whereUnique({ id: input.id })
				.select("buildStatus", "designStatus")
				.first()
			if (!project) throw new HttpError("NOT_FOUND", "Project not found")
			const status = statusFor(project, input.phase)
			if (status === PhaseStatus.draft)
				throw new HttpError("VALIDATION_FAILED", "That phase has not been submitted, so it has no Airtable row")

			const result = await trackSideEffect(
				"airtable",
				{
					actorEmail: context.gate.user.email,
					actorId: context.gate.user.id,
					metadata: { manual: true, phase: input.phase },
					targetId: input.id,
					targetType: "ThemeProject",
				},
				() => syncSubmissionToYsws(input.id, input.phase),
			)

			if (result && "skipped" in result)
				throw new HttpError(
					"UNAVAILABLE",
					`Airtable did not take the sync (${result.skipped}); check the deployment configuration`,
				)

			return { result }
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

	/** Move one printer award along its fulfilment path, or revoke it. */
	updatePrinterAward: fulfillOrders
		.input(printerAwardUpdateSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...data } = input
			const award = await updatePrinterAwardStatus(id, data, context.gate.user.id, context.gate.user.email)
			return { award }
		}),

	/**
	 * One project's extension and/or theme. The extension reopens that project alone; the theme move re-files it without touching its review state.
	 */
	updateThemeProject: manageProgram
		.input(projectExtensionSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...parsed } = input

			const before = await db.orm.public.ThemeProject.where({ deletedAt: null, id })
				.select(
					"designStatus",
					"grantEmittedAt",
					"requestedTier",
					"starterProjectId",
					"submissionExtensionUntil",
					"theme",
					"tier",
					"userId",
				)
				.first()
			if (!before) throw new HttpError("NOT_FOUND", "Project not found")

			// The extension half of this edit is the same self-granted deadline `setWeekExtension` refuses.
			if (
				before.userId === context.gate.user.id
				&& parsed.submissionExtensionUntil !== undefined
				&& parsed.submissionExtensionUntil !== before.submissionExtensionUntil
			)
				throw new HttpError("FORBIDDEN", "You cannot extend your own project")

			const data: {
				starterProjectId?: string | null
				submissionExtensionUntil?: string | null
				theme?: Theme
				warmupPhase?: null
			} = {}
			if (parsed.submissionExtensionUntil !== undefined)
				data.submissionExtensionUntil = parsed.submissionExtensionUntil
					? formatDbTimestamp(parsed.submissionExtensionUntil)
					: null

			if (parsed.theme !== undefined && parsed.theme !== before.theme) {
				if (parsed.theme !== Theme.WARMUP) {
					const clash = await db.orm.public.ThemeProject.where({
						deletedAt: null,
						theme: parsed.theme,
						userId: before.userId,
					})
						.where(project => project.id.neq(id))
						.select("id")
						.first()
					if (clash) throw new HttpError("CONFLICT", "That maker already has a live project on the target theme")
				}
				data.theme = parsed.theme
				if (parsed.theme !== Theme.WARMUP) data.warmupPhase = null
			}

			const target = { designStatus: before.designStatus, requestedTier: before.requestedTier, tier: before.tier }
			const starter = parsed.starterProjectId
			if (starter !== undefined && starter !== before.starterProjectId) {
				// The starter sets what the design card may pay.
				assertNotOwn(before.userId, context.gate.user.id, "You cannot change the starter on your own project")
				if (before.grantEmittedAt)
					throw new HttpError(
						"CONFLICT",
						"The design has already been funded, so its starter can no longer change what the card pays",
					)
				const problem = starterProblem({ ...target, theme: data.theme ?? before.theme }, starter)
				if (problem) throw new HttpError("VALIDATION_FAILED", problem)
				data.starterProjectId = starter
			}
			const keptStarter = data.starterProjectId === undefined ? before.starterProjectId : data.starterProjectId
			if (data.theme !== undefined && keptStarter !== null) {
				const problem = starterProblem({ ...target, theme: data.theme }, keptStarter)
				if (problem)
					throw new HttpError(
						"VALIDATION_FAILED",
						`Clear the starter before moving this project: ${problem.toLowerCase()}`,
					)
			}

			if (Object.keys(data).length === 0) return { project: { id } }

			let updated: Pick<Models.public_ThemeProject, "id" | "starterProjectId" | "theme" | "submissionExtensionUntil">
			try {
				const row = await db.orm.public.ThemeProject.where({ id })
					.select("id", "starterProjectId", "theme", "submissionExtensionUntil")
					.updateFirst(data)
				if (!row) throw new HttpError("NOT_FOUND", "Project not found")
				updated = row
			} catch (err) {
				if (isUniqueViolation(err))
					throw new HttpError("CONFLICT", "That maker already has a live project on the target theme")
				throw err
			}
			if (!isTruthy(updated)) throw new HttpError("NOT_FOUND", "Project not found")

			if (data.submissionExtensionUntil !== undefined)
				await logGateAudit(context.gate, {
					action: AuditAction.ADMIN_GRANT_EXTENSION,
					metadata: {
						after:
							updated.submissionExtensionUntil === null
								? null
								: parseDbTimestamp(updated.submissionExtensionUntil).toISOString(),
						before:
							before.submissionExtensionUntil === null
								? null
								: parseDbTimestamp(before.submissionExtensionUntil).toISOString(),
					},
					targetId: id,
					targetType: "ThemeProject",
				})

			if (data.theme !== undefined)
				await logGateAudit(context.gate, {
					action: AuditAction.ADMIN_MOVE_PROJECT,
					metadata: { after: updated.theme, before: before.theme },
					targetId: id,
					targetType: "ThemeProject",
				})

			if (data.starterProjectId !== undefined)
				await logGateAudit(context.gate, {
					action: AuditAction.ADMIN_SET_PROJECT_STARTER,
					metadata: { after: updated.starterProjectId, before: before.starterProjectId },
					targetId: id,
					targetType: "ThemeProject",
				})

			return {
				project: {
					...updated,
					submissionExtensionUntil:
						updated.submissionExtensionUntil === null
							? null
							: parseDbTimestamp(updated.submissionExtensionUntil).toISOString(),
				},
			}
		}),
}
