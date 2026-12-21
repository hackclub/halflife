import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { Role } from "@/lib/enums"
import { auditState, capture, dbState, feedState, installRpcMocks, orpcCode } from "./test-mocks"
import { adminState } from "./test-mocks-admin"
import { projectsState } from "./test-mocks-projects"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")
const { rpcErrorData } = await import("@/lib/rpc/client")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	adminState.airtableSkipped = false
	adminState.bomBlock = null
	adminState.csvCalls = []
	adminState.csvProblems = false
	adminState.identityVerified = true
	adminState.moderationCalls = []
	adminState.starterProblem = null
	feedState.moderationCalls = []
	auditState.entries = []
	dbState.adminCount = 2
	dbState.bomCurrent = []
	dbState.bomLatest = null
	dbState.createdSessions = []
	dbState.emailTaken = null
	dbState.eventRow = {
		colour: "SLATE",
		createdAt: "2026-01-01 00:00:00",
		endsAt: null,
		id: "event-1",
		published: true,
		seriesId: null,
		startsAt: "2026-01-02 00:00:00",
		title: "Office hours",
	}
	dbState.fundingCardRow = null
	dbState.submission = null
	dbState.ledgerRows = [
		{
			amount: 10,
			createdAt: new Date("2026-01-01T00:00:00.000Z"),
			id: "entry-1",
			kind: "ADMIN_ADJUSTMENT",
			note: null,
			user: { id: "user-1", name: "Viewer" },
		},
	]
	dbState.meUser = {
		email: "viewer@example.test",
		emailVerified: true,
		fraudFlagged: false,
		id: "user-admin",
		roles: [],
		submissionExtensionUntil: null,
	}
	dbState.project = { userId: "maker-1" }
	dbState.projectFull = {
		designStatus: "draft",
		grantEmittedAt: null,
		id: "project-1",
		requestedTier: 2,
		starterProjectId: null,
		submissionExtensionUntil: null,
		theme: "PCB",
		tier: 2,
		title: "Proj",
		userId: "maker-1",
	}
	dbState.reportRow = { status: "OPEN" }
	dbState.roleRow = null
	dbState.settingsRow = {
		airtableSyncEnabled: true,
		autoTakedownReportThreshold: 3,
		buildSubmissionsLastDay: null,
		designSubmissionsLastDay: null,
		eventStartDate: "2026-01-01 00:00:00",
		grantReissueEnabled: false,
		programTimezone: "UTC",
		repoSyncEnabled: true,
		reviewClaimTtlMinutes: 60,
		shopClosesAt: null,
		shopGraceDays: 7,
		shopOpen: true,
		submissionsCloseAt: null,
		submissionsOpen: true,
	}
	dbState.themeProjectRow = null
	dbState.upcomingEvents = [{ id: "event-1", published: true, startsAt: "2026-01-02 00:00:00", title: "Office hours" }]
	dbState.updateCount = 1
	dbState.userUpdates = []
	dbState.weekExtension = null
	projectsState.airtableSkipped = false
})

afterAll(() => {
	mock.restore()
})

describe("admin users", () => {
	test("listUsers passes the directory page through", async () => {
		const page = await client.admin.listUsers({ limit: 5 })
		expect(page.items[0]?.email).toBe("viewer@example.test")
		expect(page.nextCursor).toBeNull()
	})

	test("updateUserFlags audits a fraud flag change and an email change clears verification", async () => {
		await client.admin.updateUserFlags({ fraudFlagged: true, id: "user-1" })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_FLAG_FRAUD"])

		auditState.entries = []
		await client.admin.updateUserFlags({ email: "new@example.test", id: "user-1" })
		expect(dbState.userUpdates.at(-1)).toMatchObject({ email: "new@example.test", emailVerified: false })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_CHANGE_EMAIL"])
	})

	test("updateUserFlags refuses an email another user already holds", async () => {
		dbState.emailTaken = { id: "user-other" }
		const err = await capture(() => client.admin.updateUserFlags({ email: "taken@example.test", id: "user-1" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("grantRole refuses a role already held; revokeRole refuses the last admin", async () => {
		dbState.roleRow = { id: "role-1" }
		const dup = await capture(() => client.admin.grantRole({ id: "user-1", role: Role.REVIEWER }))
		expect(orpcCode(dup)).toBe("CONFLICT")

		dbState.roleRow = null
		expect(await client.admin.grantRole({ id: "user-1", role: Role.REVIEWER })).toEqual({ ok: true })

		dbState.adminCount = 1
		dbState.roleRow = { id: "role-1" }
		const lastAdmin = await capture(() => client.admin.revokeRole({ id: "user-1", role: Role.ADMIN }))
		expect(orpcCode(lastAdmin)).toBe("LAST_ADMIN")
	})

	test("applyPenalty suspends through the moderation lib and refuses self-penalty", async () => {
		const suspended = await client.admin.applyPenalty({
			action: "SUSPEND",
			id: "user-1",
			reason: "spam",
			until: "2027-01-01T00:00:00.000Z",
		})
		expect(suspended.penalty).toBe("none")
		expect(adminState.moderationCalls).toEqual([
			{
				actorEmail: "admin@example.com",
				byId: "user-admin",
				fn: "suspendUser",
				reason: "spam",
				until: new Date("2027-01-01T00:00:00.000Z"),
				userId: "user-1",
			},
		])

		const self = await capture(() => client.admin.applyPenalty({ action: "UNSUSPEND", id: "user-admin" }))
		expect(orpcCode(self)).toBe("CONFLICT")
	})

	test("setWeekExtension upserts and clears", async () => {
		const set = await client.admin.setWeekExtension({
			id: "user-1",
			submissionExtensionUntil: "2026-02-01T00:00:00.000Z",
			week: 3,
		})
		expect(set).toEqual({ extension: "2026-02-01T00:00:00.000Z", week: 3 })
		const cleared = await client.admin.setWeekExtension({ id: "user-1", submissionExtensionUntil: null, week: 3 })
		expect(cleared.extension).toBeNull()
	})
})

describe("admin credit and lists", () => {
	test("adjustCredit grants to a verified maker and audits inside the transaction", async () => {
		const result = await client.admin.adjustCredit({ amount: 100, reason: "thanks", userId: "user-1" })
		expect(result.entry.balanceAfter).toBe(600)
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_ADJUST_CREDIT"])
	})

	test("adjustCredit refuses an unverified grant, a clawback past the balance, and self-adjustment", async () => {
		adminState.identityVerified = false
		const unverified = await capture(() =>
			client.admin.adjustCredit({ amount: 100, reason: "thanks", userId: "user-1" }),
		)
		expect(orpcCode(unverified)).toBe("NOT_VERIFIED")
		// A clawback is not a reward and stays allowed unverified.
		adminState.identityVerified = true

		const insufficient = await capture(() =>
			client.admin.adjustCredit({ amount: -10_000, reason: "claw", userId: "user-1" }),
		)
		expect(orpcCode(insufficient)).toBe("INSUFFICIENT_CREDIT")

		const self = await capture(() => client.admin.adjustCredit({ amount: 5, reason: "mine", userId: "user-admin" }))
		expect(orpcCode(self)).toBe("FORBIDDEN")
	})

	test("listLedger wires createdAt to ISO", async () => {
		const page = await client.admin.listLedger({ limit: 5 })
		expect(page.items[0]?.createdAt).toBe("2026-01-01T00:00:00.000Z")
	})

	test("listAdminProjects and listFulfillment pass their pages through", async () => {
		expect((await client.admin.listAdminProjects({ limit: 5 })).items[0]?.id).toBe("project-1")
		const fulfillment = await client.admin.listFulfillment({ limit: 5 })
		expect(fulfillment.items[0]?.placedAt).toBe("2026-01-01T00:00:00.000Z")
	})
})

describe("admin program", () => {
	test("createEvent writes the series and audits it with wire dates", async () => {
		const created = await client.admin.createEvent({
			colour: "CORAL",
			endsAt: "2026-02-01T00:00:00.000Z",
			published: true,
			repeatWeeks: 2,
			startsAt: "2026-01-05T19:00:00.000Z",
			title: "Office hours",
		})
		expect(created.events).toHaveLength(2)
		expect(typeof created.events[0]?.startsAt).toBe("string")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_CREATE_PROGRAM_EVENT"])
	})

	test("updateEvent refuses an end before the start", async () => {
		const err = await capture(() =>
			client.admin.updateEvent({
				endsAt: "2026-01-01T00:00:00.000Z",
				id: "event-1",
				startsAt: "2026-01-02T00:00:00.000Z",
			}),
		)
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("clearEvents deletes upcoming and audits the snapshot", async () => {
		expect(await client.admin.clearEvents()).toEqual({ deleted: 1 })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_DELETE_PROGRAM_EVENT"])
	})

	test("importProjectsCsv returns the summary and carries line problems in error data", async () => {
		const summary = await client.admin.importProjectsCsv({ csv: "a,b\n1,2" })
		expect(summary.imported).toBe(1)

		adminState.csvProblems = true
		const err = await capture(() => client.admin.importProjectsCsv({ csv: "a,b\n1,2" }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
		expect(rpcErrorData(err)).toMatchObject({ problems: [{ line: 2, message: "bad row" }] })
	})
})

describe("admin moderation", () => {
	test("resolveReport closes an open report once, then conflicts", async () => {
		expect(await client.admin.resolveReport({ id: "report-1" })).toEqual({ resolved: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_RESOLVE_REPORT"])

		auditState.entries = []
		dbState.reportRow = { status: "RESOLVED" }
		const err = await capture(() => client.admin.resolveReport({ id: "report-1" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("hidePost and restoreComment delegate and audit", async () => {
		expect(await client.admin.hidePost({ id: "post-1", reason: "spam" })).toEqual({ hidden: true })
		expect(feedState.moderationCalls).toEqual([{ byId: "user-admin", fn: "hidePost", id: "post-1", reason: "spam" }])
		expect(await client.admin.restoreComment({ id: "comment-1" })).toEqual({ restored: true })
	})
})

describe("admin ops", () => {
	test("updateThemeProject grants an extension and audits it", async () => {
		if (dbState.projectFull) dbState.projectFull.submissionExtensionUntil = "2026-03-01 00:00:00"
		const result = await client.admin.updateThemeProject({
			id: "project-1",
			submissionExtensionUntil: "2026-03-01T00:00:00.000Z",
		})
		expect("submissionExtensionUntil" in result.project ? result.project.submissionExtensionUntil : null).toBe(
			"2026-03-01T00:00:00.000Z",
		)
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_GRANT_EXTENSION"])
	})

	test("updateThemeProject refuses a theme move that clashes with a live project", async () => {
		dbState.themeProjectRow = dbState.projectFull
			? { ...dbState.projectFull, id: "other-project" }
			: { id: "other-project" }
		const err = await capture(() => client.admin.updateThemeProject({ id: "project-1", theme: "CAD" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("forceSubmitPhase refuses your own project and lands another maker's", async () => {
		if (dbState.projectFull) dbState.projectFull.userId = "user-admin"
		const own = await capture(() =>
			client.admin.forceSubmitPhase({ id: "project-1", phase: "DESIGN", reason: "admin exercising" }),
		)
		expect(orpcCode(own)).toBe("FORBIDDEN")

		if (dbState.projectFull) dbState.projectFull.userId = "maker-1"
		const forced = await client.admin.forceSubmitPhase({
			id: "project-1",
			phase: "DESIGN",
			reason: "admin exercising",
		})
		expect(forced.submission.id).toBe("sub-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_FORCE_SUBMIT_PHASE"])
	})

	test("setDesignFundingDeclined flips the newest design hand-in and audits it", async () => {
		dbState.submission = { fundingDeclined: false, id: "sub-design", phase: "DESIGN", themeProjectId: "project-1" }
		const result = await client.admin.setDesignFundingDeclined({
			fundingDeclined: true,
			id: "project-1",
			reason: "maker confirmed they are covering the parts",
		})
		expect(result).toEqual({ fundingDeclined: true, submissionId: "sub-design" })
		expect(auditState.entries.map(e => e.action)).toEqual(["ADMIN_SET_FUNDING_DECLINED"])
	})

	test("setDesignFundingDeclined refuses your own project and a hand-in already recording the choice", async () => {
		dbState.submission = { fundingDeclined: false, id: "sub-design", phase: "DESIGN", themeProjectId: "project-1" }
		if (dbState.projectFull) dbState.projectFull.userId = "user-admin"
		const own = await capture(() =>
			client.admin.setDesignFundingDeclined({ fundingDeclined: true, id: "project-1", reason: "admin exercising" }),
		)
		expect(orpcCode(own)).toBe("FORBIDDEN")

		if (dbState.projectFull) dbState.projectFull.userId = "maker-1"
		const same = await capture(() =>
			client.admin.setDesignFundingDeclined({ fundingDeclined: false, id: "project-1", reason: "admin exercising" }),
		)
		expect(orpcCode(same)).toBe("VALIDATION_FAILED")
		expect(auditState.entries).toEqual([])
	})

	test("setDesignFundingDeclined refuses once funding has been issued", async () => {
		dbState.submission = { fundingDeclined: false, id: "sub-design", phase: "DESIGN", themeProjectId: "project-1" }
		dbState.fundingCardRow = { id: "card-1", status: "ISSUED", themeProjectId: "project-1" }
		const err = await capture(() =>
			client.admin.setDesignFundingDeclined({ fundingDeclined: true, id: "project-1", reason: "admin exercising" }),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
		expect(auditState.entries).toEqual([])
	})

	test("syncThemeProjectToAirtable refuses a draft phase and reports a skip", async () => {
		const draft = await capture(() => client.admin.syncThemeProjectToAirtable({ id: "project-1", phase: "DESIGN" }))
		expect(orpcCode(draft)).toBe("VALIDATION_FAILED")

		if (dbState.projectFull) dbState.projectFull.designStatus = "approved"
		projectsState.airtableSkipped = true
		const skipped = await capture(() => client.admin.syncThemeProjectToAirtable({ id: "project-1", phase: "DESIGN" }))
		expect(orpcCode(skipped)).toBe("UNAVAILABLE")
	})

	test("legacy DM send delegates per user", async () => {
		const sent = await client.admin.sendLegacyDms({ userIds: ["u1", "u2"] })
		expect(sent.outcomes).toEqual([
			{ reason: null, status: "SENT", userId: "u1" },
			{ reason: null, status: "SENT", userId: "u2" },
		])
	})

	test("bomState, sync preview and undo round-trip through the sync helpers", async () => {
		dbState.bomCurrent = [{ name: "Old" }]
		dbState.bomLatest = {
			action: "ADMIN_SYNC_BOM",
			createdAt: "2026-01-01 00:00:00",
			id: "audit-1",
			metadata: { after: { lines: [{ name: "New" }] }, before: { lines: [{ name: "Old" }] }, path: "bom.csv" },
		}
		const state = await client.admin.bomState({ id: "project-1" })
		expect(state.count).toBe(1)
		expect(state.lastSync?.count).toBe(1)

		const preview = await client.admin.syncBomFromRepo({ apply: false, id: "project-1" })
		expect("applied" in preview && preview.applied).toBe(false)

		const undone = await client.admin.undoBomSync({ auditId: "audit-1", id: "project-1" })
		expect(undone).toEqual({ auditId: "audit-2", restored: 1, undid: "audit-1" })

		adminState.bomBlock = "The list has changed since that sync"
		const blocked = await capture(() => client.admin.undoBomSync({ auditId: "audit-1", id: "project-1" }))
		expect(orpcCode(blocked)).toBe("CONFLICT")
	})
})
