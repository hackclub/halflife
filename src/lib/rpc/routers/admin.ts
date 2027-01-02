import { z } from "zod"
import { AuditAction, requestInfo } from "@/lib/audit"
import { TOTAL_WEEKS, themeForDesignWeek } from "@/lib/config/program"
import { appendLedgerEntry, CoinBucket, getBalances, LedgerKind, lockUserCredit } from "@/lib/currency"
import { toDirectoryRows } from "@/lib/directory-rows"
import { PhaseStatus, Role } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { fulfillmentFiltersFrom, toFulfillmentJson } from "@/lib/fulfillment-sheet"
import { isIdentityVerified } from "@/lib/hca-profile"
import { ledgerKindFrom, utcDay } from "@/lib/ledger-filters"
import { lockKey } from "@/lib/locks"
import { banUser, penaltyFor, suspendUser, unbanUser, unsuspendUser } from "@/lib/moderation"
import { paginationQuery } from "@/lib/pagination"
import { hasRole, Permission } from "@/lib/permissions"
import db, { isUniqueViolation } from "@/lib/prisma8"
import { deadlinePassedFor, getProgramSettings } from "@/lib/program"
import { projectAccessFor, projectFiltersFrom, toProjectRow } from "@/lib/project-directory"
import { listLedgerEntries } from "@/lib/queries/admin-ledger"
import { listProjects } from "@/lib/queries/admin-projects"
import { listUsers, USER_STATES } from "@/lib/queries/admin-users"
import { listFulfillmentOrders } from "@/lib/queries/fulfillment"
import { logGateAudit, logGateAuditTx, mustFound } from "@/lib/rpc/router-helpers"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import {
	creditAdjustSchema,
	penaltySchema,
	roleChangeSchema,
	userFlagsSchema,
	weekExtensionSchema,
} from "@/lib/schemas/admin"
import { cuid, idInput } from "@/lib/schemas/common"
import { escapeLikePattern } from "@/lib/text"
import { DAY_MS, formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/**
 * The admin console's user and money surface: the directory, flags/email, roles, penalties, week extensions, credit adjustments, and the paged lists (users, ledger, projects, fulfilment).
 *
 * Guards are the routes' own per-endpoint permissions. The penalty write additionally requires the ADMIN role inside the handler, as the route checked it, and a credit adjustment still reads the request info before its transaction so the in-transaction audit row carries the admin's address and browser.
 *
 * The list reads migrate with the writes: their clients page through cursors over RPC now (see `useInfiniteRows`' fetcher form), so the routes are gone rather than doubled.
 */

const usersListQuery = paginationQuery.extend({
	q: z.string().trim().max(200).optional(),
	state: z.enum(USER_STATES).optional(),
	verified: z.string().trim().max(50).optional(),
})

const ledgerListQuery = paginationQuery.extend({
	from: z.string().optional(),
	kind: z.string().optional(),
	q: z.string().trim().max(200).optional(),
	to: z.string().optional(),
})

const projectsListQuery = paginationQuery.extend({
	build: z.string().optional(),
	design: z.string().optional(),
	extended: z.string().optional(),
	q: z.string().trim().max(200).optional(),
	theme: z.string().optional(),
	tier: z.string().optional(),
	unstarted: z.string().optional(),
})

const fulfillmentListQuery = paginationQuery.extend({
	delivery: z.string().optional(),
	from: z.string().optional(),
	item: z.string().optional(),
	method: z.string().optional(),
	stage: z.string().optional(),
	status: z.string().optional(),
	to: z.string().optional(),
})

export const adminUsersRouter = {
	/**
	 * Adjust one user's credit directly: grant coins, or claw them back.
	 *
	 * Issuing coins requires the maker's identity to be verified; a clawback is not a reward and stays allowed either way. The audit row joins the transaction, because a credit that outlives its audit row is the failure this exists to prevent.
	 */
	adjustCredit: writePermissionProcedure(Permission.MANAGE_CREDIT)
		.input(creditAdjustSchema)
		.handler(async ({ context, input }) => {
			const { amount, bucket, reason, userId } = input

			mustFound(await db.orm.public.User.whereUnique({ id: userId }).select("id").first(), "User not found")
			if (userId === context.gate.user.id) throw new HttpError("FORBIDDEN", "You cannot adjust your own credit")

			if (amount > 0 && !(await isIdentityVerified(userId)))
				throw new HttpError(
					"NOT_VERIFIED",
					"Coins can only be granted to a maker whose identity is verified. Ask them to verify at auth.hackclub.com, or make a negative adjustment to claw credit back.",
				)

			const { ip, userAgent } = await requestInfo()

			const entry = await db
				.transaction(async tx => {
					await lockUserCredit(tx, userId)
					const balances = await getBalances(tx, userId)
					const balance = bucket === "BANKED" ? balances.banked : balances.spendable
					if (balance + amount < 0)
						throw Object.assign(new Error("Would drive the balance negative"), {
							__insufficient: true,
							balance,
						})

					const created = await appendLedgerEntry(tx, {
						amount,
						bucket: bucket === "BANKED" ? CoinBucket.BANKED : CoinBucket.SPENDABLE,
						createdById: context.gate.user.id,
						kind: LedgerKind.ADMIN_ADJUSTMENT,
						note: sanitize(reason),
						userId,
					})

					await logGateAuditTx(tx, context.gate, {
						action: AuditAction.ADMIN_ADJUST_CREDIT,
						ip,
						metadata: {
							after: created.balanceAfter,
							amount,
							before: created.balanceBefore,
							bucket,
							reason,
						},
						targetId: userId,
						targetType: "User",
						userAgent,
					})

					return created
				})
				.catch((err: unknown) => {
					if (err && typeof err === "object" && "__insufficient" in err) return null
					throw err
				})

			if (!entry) throw new HttpError("INSUFFICIENT_CREDIT", "That adjustment would make the balance negative")

			return { entry }
		}),

	/**
	 * Hand a penalty down, or lift one.
	 *
	 * Applying one is access-changing, so the ADMIN role is required underneath the permission, and never on yourself or on a fellow admin.
	 */
	applyPenalty: writePermissionProcedure(Permission.MANAGE_USERS)
		.input(idInput.and(penaltySchema))
		.handler(async ({ context, input }) => {
			const { id, ...data } = input
			if (!hasRole(context.gate.roles, Role.ADMIN)) throw new HttpError("FORBIDDEN", "Requires the ADMIN role")

			if (id === context.gate.user.id) throw new HttpError("CONFLICT", "You cannot place a penalty on your own account")

			const target = await db.orm.public.User.whereUnique({ id })
				.include("roles", roles => roles.select("role"))
				.select("id")
				.first()
			if (!target) throw new HttpError("NOT_FOUND", "User not found")
			if (target.roles.some(r => r.role === Role.ADMIN))
				throw new HttpError("CONFLICT", "Remove their ADMIN role before penalising them")

			const { action } = data
			if (action === "SUSPEND")
				await suspendUser({
					actorEmail: context.gate.user.email,
					byId: context.gate.user.id,
					reason: data.reason,
					until: data.until,
					userId: id,
				})
			else if (action === "BAN")
				await banUser({
					actorEmail: context.gate.user.email,
					byId: context.gate.user.id,
					hideContent: data.hideContent,
					reason: data.reason,
					userId: id,
				})
			else if (action === "UNSUSPEND")
				await unsuspendUser({ actorEmail: context.gate.user.email, byId: context.gate.user.id, userId: id })
			else
				await unbanUser({
					actorEmail: context.gate.user.email,
					byId: context.gate.user.id,
					restoreContent: data.restoreContent,
					userId: id,
				})

			const row = await db.orm.public.User.whereUnique({ id })
				.select("bannedAt", "bannedById", "banReason", "suspendedById", "suspendedUntil", "suspensionReason")
				.first()
			return { penalty: row ? penaltyFor(row.bannedAt, row.suspendedUntil) : "none", ...row }
		}),

	/** Grant a role. */
	grantRole: writePermissionProcedure(Permission.MANAGE_ROLES)
		.input(roleChangeSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			mustFound(await db.orm.public.User.whereUnique({ id: input.id }).select("id").first(), "User not found")

			const existing = await db.orm.public.UserRole.where({
				role: input.role,
				userId: input.id,
			})
				.select("id")
				.first()
			if (existing) throw new HttpError("CONFLICT", "That user already holds this role")

			// The grant and its audit land together: an audit written after the commit can be lost to a failure in between, leaving a role nobody can show was given (and a retry that only reports it already held).
			const { ip, userAgent } = await requestInfo()
			try {
				await db.transaction(async tx => {
					await tx.orm.public.UserRole.create({ grantedBy: context.gate.user.id, role: input.role, userId: input.id })
					await logGateAuditTx(tx, context.gate, {
						action: AuditAction.ADMIN_GRANT_ROLE,
						ip,
						metadata: { role: input.role },
						targetId: input.id,
						targetType: "User",
						userAgent,
					})
				})
			} catch (err) {
				if (isUniqueViolation(err)) throw new HttpError("CONFLICT", "That user already holds this role")
				throw err
			}

			return { ok: true }
		}),

	/** One page of the project directory, as rows the client can draw. */
	listAdminProjects: permissionProcedure(Permission.VIEW_USERS)
		.input(projectsListQuery)
		.handler(async ({ context, input }) => {
			const { cursor, limit, ...search } = input
			const { includeDisputes, includePii } = projectAccessFor(context.gate.roles)
			const page = await listProjects({ ...projectFiltersFrom(search), cursor, limit }, { includeDisputes, includePii })
			const now = new Date()
			return { items: page.items.map(project => toProjectRow(project, now)), nextCursor: page.nextCursor }
		}),

	/** One page of the fulfilment sheet, as rows the client can draw. */
	listFulfillment: permissionProcedure(Permission.FULFILL_ORDERS)
		.input(fulfillmentListQuery)
		.handler(async ({ input }) => {
			const { cursor, limit, ...search } = input
			const page = await listFulfillmentOrders(fulfillmentFiltersFrom(search), { cursor, limit })
			return { items: page.items.map(toFulfillmentJson), nextCursor: page.nextCursor }
		}),

	/** One page of the ledger, PII gated by ADMIN|AUDITOR as the route gated it. */
	listLedger: permissionProcedure(Permission.MANAGE_CREDIT)
		.input(ledgerListQuery)
		.handler(async ({ context, input }) => {
			const { cursor, from, kind, limit, q, to } = input
			const includePii = hasRole(context.gate.roles, Role.ADMIN) || hasRole(context.gate.roles, Role.AUDITOR)
			const toDay = utcDay(to)
			const page = await listLedgerEntries(
				{
					from: utcDay(from),
					kind: ledgerKindFrom(kind),
					q,
					to: toDay ? new Date(toDay.getTime() + DAY_MS) : undefined,
				},
				{ cursor, limit },
				{ includePii },
			)
			return {
				items: page.items.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })),
				nextCursor: page.nextCursor,
			}
		}),

	/** One page of the directory as rows the client can draw, PII gated by ADMIN|AUDITOR. */
	listUsers: permissionProcedure(Permission.VIEW_USERS)
		.input(usersListQuery)
		.handler(async ({ context, input }) => {
			const includePii = hasRole(context.gate.roles, Role.ADMIN) || hasRole(context.gate.roles, Role.AUDITOR)
			const page = await listUsers(input, { includePii })
			return { items: await toDirectoryRows(page.items, includePii), nextCursor: page.nextCursor }
		}),

	/** Revoke a role, never the last admin's. */
	revokeRole: writePermissionProcedure(Permission.MANAGE_ROLES)
		.input(roleChangeSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { ip, userAgent } = await requestInfo()
			await db.transaction(async tx => {
				if (input.role === Role.ADMIN) {
					await lockKey(tx, "admin-roles")
					const target = await tx.orm.public.UserRole.where({ role: Role.ADMIN, userId: input.id }).select("id").first()
					if (target) {
						const { count: admins } = await tx.orm.public.UserRole.where({ role: Role.ADMIN }).aggregate(a => ({
							count: a.count(),
						}))
						if (admins <= 1) throw new HttpError("LAST_ADMIN", "Cannot remove the last admin")
					}
				}

				// A revoke that deleted nothing is a refusal, not a success: the caller is told the role was never held rather than writing an audit for a removal that did not happen.
				const deleted = await tx.orm.public.UserRole.where({ role: input.role, userId: input.id }).deleteAndCount()
				if (deleted === 0) throw new HttpError("NOT_FOUND", "That user does not hold this role")

				await logGateAuditTx(tx, context.gate, {
					action: AuditAction.ADMIN_REVOKE_ROLE,
					ip,
					metadata: { role: input.role },
					targetId: input.id,
					targetType: "User",
					userAgent,
				})
			})

			return { ok: true }
		}),

	/**
	 * One week's extension, granted on the week rather than on its project, so it survives the wait for the project row to exist.
	 */
	setWeekExtension: writePermissionProcedure(Permission.MANAGE_USERS)
		.input(weekExtensionSchema.extend({ id: cuid, week: z.number().int().min(1).max(TOTAL_WEEKS) }))
		.handler(async ({ context, input }) => {
			const { id, submissionExtensionUntil: until, week } = input

			// An extension for yourself is a deadline you grant your own work; the same "admins are not exempt" rule
			// that bars adjusting your own credit bars it, and another admin can grant it instead.
			if (id === context.gate.user.id) throw new HttpError("FORBIDDEN", "You cannot grant yourself a week extension")

			mustFound(await db.orm.public.User.whereUnique({ id }).select("id").first(), "User not found")

			const before = await db.orm.public.WeekExtension.whereUnique({ userId: id, week })
				.select("submissionExtensionUntil")
				.first()

			// The week's row alone stops at the design deadline, because a late join writes it too. Time an admin gives goes on the design as well, which carries its journal and Submit past it.
			const theme = themeForDesignWeek(week)
			const designs = db.orm.public.ThemeProject.where({ deletedAt: null, theme: theme ?? undefined, userId: id })
			const undecided = designs.where(project =>
				project.designStatus.in([PhaseStatus.draft, PhaseStatus.update_requested, PhaseStatus.in_review]),
			)
			// Past the deadline no new design can be started, so without an open one the grant would do nothing.
			if (
				theme
				&& until
				&& deadlinePassedFor(await getProgramSettings(), week)
				&& !(await undecided.select("id").first())
			)
				throw new HttpError("CONFLICT", "They have no open project for this week, so there is nothing to extend")

			if (until === null) await db.orm.public.WeekExtension.where({ userId: id, week }).deleteAndCount()
			else
				await db.orm.public.WeekExtension.upsert({
					conflictOn: { userId: id, week },
					create: { submissionExtensionUntil: formatDbTimestamp(until), userId: id, week },
					update: { submissionExtensionUntil: formatDbTimestamp(until) },
				})

			// Taking it back applies to a decided design as well, so reopening that design later does not bring the old date with it.
			if (theme)
				await (until ? undecided : designs).updateAndCount({ designReopenedUntil: until && formatDbTimestamp(until) })

			await logGateAudit(context.gate, {
				action: AuditAction.ADMIN_GRANT_EXTENSION,
				metadata: {
					after: until?.toISOString() ?? null,
					before: before ? parseDbTimestamp(before.submissionExtensionUntil).toISOString() : null,
					week,
				},
				targetId: id,
				targetType: "User",
			})

			return { extension: until?.toISOString() ?? null, week }
		}),

	/**
	 * Flag or unflag fraud, change the stored email, and/or grant a submission extension on a user row.
	 *
	 * A typed-in email is stored exactly as typed and clears `emailVerified`: an address a human typed has no HCA proof behind it, so it must not stay marked verified for account-linking purposes.
	 */
	updateUserFlags: writePermissionProcedure(Permission.MANAGE_USERS)
		.input(userFlagsSchema.extend({ id: cuid }))
		.handler(async ({ context, input }) => {
			const { id, ...data } = input

			// Clearing your own fraud flag lifts the payout hold on your own account, and extending your own
			// submissions is granting yourself time: neither is an admin's to do for themselves, so both refuse on
			// the actor. An email correction on your own row is left alone – it grants nothing.
			if (
				id === context.gate.user.id
				&& (data.fraudFlagged !== undefined || data.submissionExtensionUntil !== undefined)
			)
				throw new HttpError("FORBIDDEN", "You cannot change your own fraud flag or submission extension")

			const before = await db.orm.public.User.whereUnique({ id })
				.select("email", "fraudFlagged", "submissionExtensionUntil")
				.first()
			if (!before) throw new HttpError("NOT_FOUND", "User not found")

			const nextEmail = data.email
			const emailChanged = nextEmail !== undefined && nextEmail !== before.email
			if (emailChanged) {
				const taken = await db.orm.public.User.where(user => user.email.ilike(escapeLikePattern(nextEmail)))
					.where(user => user.id.neq(id))
					.select("id")
					.first()
				if (taken) throw new HttpError("CONFLICT", "Another user already has that email address")
			}

			// The update and its audits land together, so a flags change can never commit unaudited (a fraud flag, above all).
			const { ip, userAgent } = await requestInfo()
			const auditBase = {
				ip,
				targetId: id,
				targetType: "User",
				userAgent,
			}
			let updated: {
				email: string
				emailVerified: boolean
				fraudFlagged: boolean
				id: string
				submissionExtensionUntil: string | null
			}
			try {
				updated = await db.transaction(async tx => {
					const row = await tx.orm.public.User.where({ id })
						.select("email", "emailVerified", "fraudFlagged", "id", "submissionExtensionUntil")
						.updateFirst({
							...(data.fraudFlagged === undefined ? {} : { fraudFlagged: data.fraudFlagged }),
							...(data.submissionExtensionUntil === undefined
								? {}
								: {
										submissionExtensionUntil: null,
									}),
							...(data.email === undefined ? {} : { email: data.email }),
							...(emailChanged ? { emailVerified: false } : {}),
						})
					if (!row) throw new HttpError("NOT_FOUND", "User not found")

					if (data.fraudFlagged !== undefined && data.fraudFlagged !== before.fraudFlagged)
						await logGateAuditTx(tx, context.gate, {
							action: data.fraudFlagged ? AuditAction.ADMIN_FLAG_FRAUD : AuditAction.ADMIN_UNFLAG_FRAUD,
							...auditBase,
							metadata: { after: data.fraudFlagged, before: before.fraudFlagged },
						})

					if (emailChanged)
						await logGateAuditTx(tx, context.gate, {
							action: AuditAction.ADMIN_CHANGE_EMAIL,
							...auditBase,
							metadata: { after: data.email ?? null, before: before.email, emailVerified: false },
						})

					if (data.submissionExtensionUntil !== undefined)
						await logGateAuditTx(tx, context.gate, {
							action: AuditAction.ADMIN_GRANT_EXTENSION,
							...auditBase,
							metadata: {
								after: null,
								before: before.submissionExtensionUntil
									? parseDbTimestamp(before.submissionExtensionUntil).toISOString()
									: null,
							},
						})

					return {
						...row,
						submissionExtensionUntil: row.submissionExtensionUntil
							? parseDbTimestamp(row.submissionExtensionUntil).toISOString()
							: null,
					}
				})
			} catch (err) {
				if (isUniqueViolation(err)) throw new HttpError("CONFLICT", "Another user already has that email address")
				throw err
			}

			return { user: updated }
		}),
}
