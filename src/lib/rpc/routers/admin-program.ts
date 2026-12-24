import { z } from "zod"
import { replayDecisionByHand } from "@/lib/airtable/decision-replay"
import { AuditAction } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { importMacondoProjects } from "@/lib/macondo-projects-csv"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { getProgramSettings, startOfDay } from "@/lib/program"
import { logGateAudit, mustFound } from "@/lib/rpc/router-helpers"
import { writePermissionProcedure } from "@/lib/rpc/server"
import { programEventCreateSchema, programEventUpdateSchema, programSettingsSchema } from "@/lib/schemas/admin"
import { cuid, idInput, phaseBodySchema } from "@/lib/schemas/common"
import { addWeeksInZone, formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * The programme calendar and settings the admin console edits, plus the Macondo CSV import and the retry of a decision Airtable missed.
 *
 * The Airtable import stays REST deliberately: it runs for minutes under its own 300s budget, which the shared RPC route's 60s does not grant, and raising the shared budget for one import would loosen it for every procedure. The CSV import here is a JSON body (the file's text, read in the browser), not multipart, so it fits a procedure; its per-line problems ride back in the refusal's error data, as the route's envelope carried them.
 */

const manageProgram = writePermissionProcedure(Permission.MANAGE_PROGRAM)

const iso = (value: string | null): string | null => parseNullableTimestamp(value)?.toISOString() ?? null

export const adminProgramRouter = {
	/** Clear every upcoming event, auditing the full pre-delete snapshot first. */
	clearEvents: manageProgram.handler(async ({ context }) => {
		const { programTimezone } = await getProgramSettings()
		const threshold = startOfDay(new Date(), programTimezone)

		const upcoming = await db.orm.public.ProgramEvent.where(event => event.startsAt.gte(formatDbTimestamp(threshold)))
			.select("id", "published", "startsAt", "title")
			.orderBy(event => event.startsAt.asc())
			.all()

		if (upcoming.length > 0)
			await db.orm.public.ProgramEvent.where(event => event.id.in(upcoming.map(row => row.id))).deleteAndCount()

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_DELETE_PROGRAM_EVENT,
			metadata: {
				events: upcoming.map(row => ({
					id: row.id,
					published: row.published,
					startsAt: row.startsAt,
					title: row.title,
				})),
				threshold: threshold.toISOString(),
				upcomingCleared: upcoming.length,
			},
			targetId: null,
			targetType: "ProgramEvent",
		})

		return { deleted: upcoming.length }
	}),
	/**
	 * Put something on the programme calendar. `repeatWeeks` writes the whole series in one call, one transaction, with offsets added in the programme's own zone.
	 */
	createEvent: manageProgram.input(programEventCreateSchema).handler(async ({ context, input }) => {
		const { repeatWeeks, ...fields } = input
		const { programTimezone } = await getProgramSettings()

		const seriesId = repeatWeeks > 1 ? crypto.randomUUID() : null

		const events = await db.transaction(async tx => {
			const rows: { id: string; startsAt: Date }[] = []
			for (let week = 0; week < repeatWeeks; week++) {
				const created = await tx.orm.public.ProgramEvent.create({
					...fields,
					colour: fields.colour,
					createdById: context.gate.user.id,
					description: fields.description ?? null,
					endsAt: fields.endsAt ? formatDbTimestamp(addWeeksInZone(fields.endsAt, week, programTimezone)) : null,
					published: fields.published,
					seriesId,
					startsAt: formatDbTimestamp(addWeeksInZone(fields.startsAt, week, programTimezone)),
					title: fields.title,
				})
				rows.push({ id: created.id, startsAt: parseDbTimestamp(created.startsAt) })
			}
			return rows
		})

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_CREATE_PROGRAM_EVENT,
			metadata: {
				after: {
					colour: fields.colour,
					endsAt: fields.endsAt?.toISOString() ?? null,
					occurrences: repeatWeeks,
					published: fields.published,
					seriesId,
					startsAt: fields.startsAt.toISOString(),
					title: fields.title,
				},
			},
			targetId: seriesId ?? events[0]?.id ?? null,
			targetType: "ProgramEvent",
		})

		return { events: events.map(e => ({ id: e.id, startsAt: e.startsAt.toISOString() })), seriesId }
	}),

	/** Remove one occurrence, for good. */
	deleteEvent: manageProgram.input(idInput).handler(async ({ context, input }) => {
		const before = mustFound(await db.orm.public.ProgramEvent.whereUnique({ id: input.id }).first(), "Event not found")

		await db.orm.public.ProgramEvent.where({ id: input.id }).deleteFirst()

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_DELETE_PROGRAM_EVENT,
			metadata: {
				before: {
					colour: before.colour,
					endsAt: parseNullableTimestamp(before.endsAt)?.toISOString() ?? null,
					seriesId: before.seriesId,
					startsAt: parseDbTimestamp(before.startsAt).toISOString(),
					title: before.title,
				},
			},
			targetId: input.id,
			targetType: "ProgramEvent",
		})

		return { id: input.id }
	}),

	/**
	 * Import warm-up projects from a Macondo CSV export – one ThemeProject (Theme.WARMUP), with each entry in the row's `journals` column filed as a work session. Idempotent on the CSV's project_id.
	 */
	importProjectsCsv: manageProgram
		.input(z.object({ csv: z.string().min(1).max(10_000_000) }).strict())
		.handler(({ context, input }) =>
			importMacondoProjects({ email: context.gate.user.email, id: context.gate.user.id }, input.csv),
		),

	/**
	 * Send one review decision to Airtable again, after its first write failed. The hourly job does the same, but only where it is sure the maker has not been emailed yet; an admin asking is what overrides that.
	 */
	retryReviewDecision: manageProgram
		.input(phaseBodySchema.extend({ id: cuid }).strict())
		.handler(async ({ context, input }) => {
			const outcome = await replayDecisionByHand(input.id, input.phase)
			if (outcome?.verdict === "superseded")
				throw new HttpError("CONFLICT", "The decision changed while it was being sent, so nothing was sent. Try again")
			if (outcome && "detail" in outcome)
				throw new HttpError("UNAVAILABLE", `Airtable did not take the decision: ${outcome.detail}`)
			await logGateAudit(context.gate, {
				action: AuditAction.AIRTABLE_SYNC_SUCCESS,
				metadata: { decisionPhase: input.phase, manual: true, verdict: outcome?.verdict ?? "not_outstanding" },
				targetId: input.id,
				targetType: "ThemeProject",
			})
			return { ok: true }
		}),

	/**
	 * Move, retitle or cancel one occurrence. The end is checked against the row's other field, which a partial update may not carry.
	 */
	updateEvent: manageProgram
		.input(programEventUpdateSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...data } = input

			const before = mustFound(await db.orm.public.ProgramEvent.whereUnique({ id }).first(), "Event not found")

			const startsAt = data.startsAt ?? parseDbTimestamp(before.startsAt)
			const endsAt = data.endsAt === undefined ? (before.endsAt ? parseDbTimestamp(before.endsAt) : null) : data.endsAt
			if (endsAt && endsAt <= startsAt) throw new HttpError("VALIDATION_FAILED", "An event has to end after it starts")

			const updated = await db.orm.public.ProgramEvent.where({ id }).updateFirst({
				...data,
				endsAt: data.endsAt === undefined ? undefined : data.endsAt === null ? null : formatDbTimestamp(data.endsAt),
				startsAt: data.startsAt === undefined ? undefined : formatDbTimestamp(data.startsAt),
			})
			if (!updated) throw new HttpError("NOT_FOUND", "Event not found")
			const event = {
				...updated,
				createdAt: parseDbTimestamp(updated.createdAt).toISOString(),
				endsAt: iso(updated.endsAt),
				startsAt: parseDbTimestamp(updated.startsAt).toISOString(),
			}

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_UPDATE_PROGRAM_EVENT,
				metadata: {
					after: {
						colour: event.colour,
						endsAt: event.endsAt,
						published: event.published,
						startsAt: event.startsAt,
						title: event.title,
					},
					before: {
						colour: before.colour,
						endsAt: parseNullableTimestamp(before.endsAt)?.toISOString() ?? null,
						published: before.published,
						startsAt: parseDbTimestamp(before.startsAt).toISOString(),
						title: before.title,
					},
				},
				targetId: id,
				targetType: "ProgramEvent",
			})

			return { event }
		}),

	/**
	 * The kill switches: programme toggles and close dates, in a row with an audit trail rather than env vars nobody flips.
	 */
	updateProgramSettings: manageProgram.input(programSettingsSchema).handler(async ({ context, input }) => {
		const before = await getProgramSettings()
		const { eventStartDate, shopClosesAt, submissionsCloseAt, ...rest } = input

		const row = await db.orm.public.ProgramSettings.where({ id: "singleton" }).updateFirst({
			...rest,
			...(eventStartDate === undefined ? {} : { eventStartDate: formatDbTimestamp(eventStartDate) }),
			...(shopClosesAt === undefined ? {} : { shopClosesAt: shopClosesAt ? formatDbTimestamp(shopClosesAt) : null }),
			...(submissionsCloseAt === undefined
				? {}
				: { submissionsCloseAt: submissionsCloseAt ? formatDbTimestamp(submissionsCloseAt) : null }),
			updatedById: context.gate.user.id,
		})
		if (!row) throw new HttpError("NOT_FOUND", "Settings not found")
		const settings = {
			...row,
			eventStartDate: parseDbTimestamp(row.eventStartDate).toISOString(),
			shopClosesAt: iso(row.shopClosesAt),
			submissionsCloseAt: iso(row.submissionsCloseAt),
		}

		await logGateAudit(context.gate, {
			action: AuditAction.ADMIN_UPDATE_PROGRAM_SETTINGS,
			metadata: {
				after: {
					airtableSyncEnabled: settings.airtableSyncEnabled,
					autoTakedownReportThreshold: settings.autoTakedownReportThreshold,
					buildSubmissionsLastDay: settings.buildSubmissionsLastDay,
					designSubmissionsLastDay: settings.designSubmissionsLastDay,
					eventStartDate: settings.eventStartDate,
					grantReissueEnabled: settings.grantReissueEnabled,
					programTimezone: settings.programTimezone,
					repoSyncEnabled: settings.repoSyncEnabled,
					reviewClaimTtlMinutes: settings.reviewClaimTtlMinutes,
					shopClosesAt: settings.shopClosesAt,
					shopGraceDays: settings.shopGraceDays,
					shopOpen: settings.shopOpen,
					submissionsCloseAt: settings.submissionsCloseAt,
					submissionsOpen: settings.submissionsOpen,
				},
				before: {
					airtableSyncEnabled: before.airtableSyncEnabled,
					autoTakedownReportThreshold: before.autoTakedownReportThreshold,
					buildSubmissionsLastDay: before.buildSubmissionsLastDay,
					designSubmissionsLastDay: before.designSubmissionsLastDay,
					eventStartDate: before.eventStartDate.toISOString(),
					grantReissueEnabled: before.grantReissueEnabled,
					programTimezone: before.programTimezone,
					repoSyncEnabled: before.repoSyncEnabled,
					reviewClaimTtlMinutes: before.reviewClaimTtlMinutes,
					shopClosesAt: before.shopClosesAt?.toISOString() ?? null,
					shopGraceDays: before.shopGraceDays,
					shopOpen: before.shopOpen,
					submissionsCloseAt: before.submissionsCloseAt?.toISOString() ?? null,
					submissionsOpen: before.submissionsOpen,
				},
			},
			targetId: "singleton",
			targetType: "ProgramSettings",
		})

		return { settings }
	}),
}
