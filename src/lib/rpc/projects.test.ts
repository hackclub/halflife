import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { PRINTERS } from "@/lib/config/printers"
import { ParticipantGoal, Phase } from "@/lib/enums"
import { auditState, capture, dbState, installRpcMocks, orpcCode, profileState, programState } from "./test-mocks"
import { projectsState } from "./test-mocks-projects"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	programState.accessOpen = true
	programState.editLock = null
	programState.weekOpen = true
	projectsState.analyticsCalls = []
	projectsState.blocked = null
	projectsState.confirmedUpload = { contentType: "image/png", folder: "sessions" }
	projectsState.ensureCalls = []
	projectsState.propagateCalls = []
	projectsState.reopenCalls = []
	projectsState.reopenedUntil = null
	projectsState.repoSyncCalls = []
	projectsState.repoSyncFull = { repo: "https://github.com/x/y", syncRepoDiffers: true }
	projectsState.submitCalls = []
	projectsState.unsubmitCalls = []
	projectsState.uploadExists = false
	projectsState.warmupCalls = []
	projectsState.warmupOpen = true
	profileState.identityNeeded = true
	auditState.entries = []
	dbState.createdSessions = []
	dbState.meUser = { id: "user-admin", submissionExtensionUntil: null }
	dbState.projectFull = {
		artifactLinks: [],
		buildReviewedById: "rev-1",
		buildStatus: "draft",
		coverImageKey: null,
		description: "old desc",
		designReviewedById: "rev-2",
		designStatus: "draft",
		githubRepo: "https://github.com/x/old",
		grantEmittedAt: null,
		id: "project-1",
		participantGoal: "FULL_FUNDING",
		printerGoalId: null,
		requestedTier: 2,
		starterProjectId: null,
		theme: "PCB",
		title: "Old title",
		userId: "user-admin",
	}
	dbState.projectSubmissions = []
	dbState.sessionRow = {
		content: "![Broken board](https://assets.test/sessions/user-admin/oldhash.png)",
		effectiveDate: "2026-01-01",
		hoursApproved: null,
		hoursClaimed: 1,
		hoursSource: "MANUAL",
		id: "session-1",
		phase: "DESIGN",
		themeProject: { buildStatus: "draft", designStatus: "draft", theme: "PCB" },
		title: "old",
		weekNumber: 1,
	}
	dbState.sessionTimelapseRows = []
	dbState.updateCount = 1
	dbState.updatedSession = {
		createdAt: "2026-01-01 00:00:00",
		deletedAt: null,
		hoursClaimed: 2,
		id: "session-1",
		reviewedAt: null,
		title: "new",
		weekNumber: 1,
	}
	dbState.createdSessionFull = { id: "session-1", media: [], timelapses: [], weekNumber: 1 }
})

afterAll(() => {
	mock.restore()
})

describe("project creation", () => {
	test("create makes the week's project once and returns its id", async () => {
		expect(await client.projects.create({ weekId: 1 })).toEqual({ id: "project-1" })
		expect(projectsState.ensureCalls).toEqual([{ userId: "user-admin" }])
	})

	test("create on a reopened week extends the new project until the deadline, and audits it", async () => {
		const until = new Date("2026-12-20T23:59:00.000Z")
		projectsState.reopenedUntil = until
		expect(await client.projects.create({ weekId: 1 })).toEqual({ id: "project-1" })
		expect(projectsState.reopenCalls).toEqual([{ projectId: "project-1", until: until.toISOString() }])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UPDATE_PROJECT"])
	})

	test("create on an ordinary week leaves the project's extension alone", async () => {
		expect(await client.projects.create({ weekId: 1 })).toEqual({ id: "project-1" })
		expect(projectsState.reopenCalls).toEqual([])
		expect(auditState.entries).toEqual([])
	})

	test("createWarmup starts a warm-up and refuses once the window closes", async () => {
		expect(
			await client.projects.createWarmup({
				description: "a thing",
				phase: Phase.DESIGN,
				requestedTier: 1,
				title: "Warmup idea",
			}),
		).toEqual({ id: "warmup-1" })
		expect(projectsState.warmupCalls[0]?.warmupPhase).toBe(Phase.DESIGN)

		projectsState.warmupOpen = false
		const err = await capture(() =>
			client.projects.createWarmup({ phase: Phase.DESIGN, requestedTier: 1, title: "Too late" }),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
	})
})

describe("project update and delete", () => {
	test("update strips reviewer ids from the returned row and audits before/after", async () => {
		const result = await client.projects.update({ id: "project-1", title: "New title" })
		expect("buildReviewedById" in result.project).toBe(false)
		expect("designReviewedById" in result.project).toBe(false)
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UPDATE_PROJECT"])
	})

	test("update with nothing to change is refused", async () => {
		const err = await capture(() => client.projects.update({ id: "project-1" }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("update on an in-review phase is locked", async () => {
		if (dbState.projectFull) dbState.projectFull.designStatus = "in_review"
		const err = await capture(() => client.projects.update({ id: "project-1", title: "New title" }))
		expect(orpcCode(err)).toBe("PHASE_LOCKED")
	})

	test("deleteProject refuses a blocked project and soft-deletes an open one", async () => {
		projectsState.blocked = "This project has a grant"
		const refused = await capture(() => client.projects.deleteProject({ id: "project-1" }))
		expect(orpcCode(refused)).toBe("PHASE_LOCKED")

		projectsState.blocked = null
		expect(await client.projects.deleteProject({ id: "project-1" })).toEqual({ ok: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_DELETE_PROJECT"])
	})
})

describe("submit and unsubmit", () => {
	test("submit lands the phase, audits, and propagates", async () => {
		const result = await client.projects.submit({ id: "project-1", phase: Phase.DESIGN })
		expect(result.submission.id).toBe("sub-1")
		expect(projectsState.submitCalls).toHaveLength(1)
		expect(projectsState.propagateCalls).toEqual(["submit"])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_SUBMIT_PHASE"])
	})

	test("unsubmit takes the phase back out of review", async () => {
		expect(await client.projects.unsubmit({ id: "project-1", phase: Phase.BUILD })).toEqual({ ok: true })
		expect(projectsState.propagateCalls).toEqual(["withdraw"])
	})
})

describe("linkSyncRepo and preflight", () => {
	test("linkSyncRepo writes the sync target and reschedules the sync", async () => {
		expect(await client.projects.linkSyncRepo({ id: "project-1" })).toEqual({
			githubRepo: "https://github.com/x/y",
		})
		expect(projectsState.repoSyncCalls).toEqual(["project-1"])
	})

	test("linkSyncRepo refuses when there is no different repo to link", async () => {
		projectsState.repoSyncFull = { ...projectsState.repoSyncFull, repo: null, syncRepoDiffers: false }
		const err = await capture(() => client.projects.linkSyncRepo({ id: "project-1" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})

	test("preflight appends the identity row after the repo checks", async () => {
		const result = await client.projects.preflight({ id: "project-1" })
		expect(result.canSubmit).toBe(true)
		expect(result.checks.map(c => c.key)).toEqual(["readme", "identity"])
	})

	test("preflight refuses another maker's project", async () => {
		dbState.projectFull = null
		const err = await capture(() => client.projects.preflight({ id: "project-1" }))
		expect(orpcCode(err)).toBe("NOT_FOUND")
	})
})

describe("sessions", () => {
	test("createSession lands the entry and audits it", async () => {
		const created = await client.projects.createSession({
			content: "did things",
			hoursClaimed: 1.5,
			id: "project-1",
			phase: Phase.DESIGN,
			timelapses: [],
			title: "Worked",
		})
		expect(created.session.id).toBe("session-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_CREATE_SESSION"])
	})

	test("createSession refuses while the phase is in review", async () => {
		if (dbState.projectFull) dbState.projectFull.designStatus = "in_review"
		const err = await capture(() =>
			client.projects.createSession({
				hoursClaimed: 1,
				id: "project-1",
				phase: Phase.DESIGN,
				timelapses: [],
				title: "Worked",
			}),
		)
		expect(orpcCode(err)).toBe("PHASE_LOCKED")
	})

	test("createSession refuses when the project is deleted after the first check", async () => {
		const row = dbState.projectFull
		let reads = 0
		Object.defineProperty(dbState, "projectFull", {
			configurable: true,
			get: () => {
				reads += 1
				return reads === 1 ? row : null
			},
		})
		const err = await capture(() =>
			client.projects.createSession({
				hoursClaimed: 1,
				id: "project-1",
				phase: Phase.DESIGN,
				timelapses: [],
				title: "Worked",
			}),
		)
		Object.defineProperty(dbState, "projectFull", { configurable: true, enumerable: true, value: row, writable: true })
		expect(orpcCode(err)).toBe("NOT_FOUND")
		expect(dbState.createdSessions).toEqual([])
	})

	test("updateSession edits the entry and wires its dates to ISO", async () => {
		const result = await client.projects.updateSession({
			hoursClaimed: 2,
			id: "project-1",
			sessionId: "session-1",
			title: "new",
		})
		expect(result.session.createdAt).toBe("2026-01-01T00:00:00.000Z")
		expect(result.session.title).toBe("new")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UPDATE_SESSION"])
	})

	test("updateSession refuses a missing entry", async () => {
		dbState.sessionRow = null
		const err = await capture(() =>
			client.projects.updateSession({ id: "project-1", sessionId: "session-1", title: "new" }),
		)
		expect(orpcCode(err)).toBe("NOT_FOUND")
	})

	test("replaceMissingImage swaps only the broken image destination and audits it", async () => {
		process.env.S3_PUBLIC_URL = "https://assets.test"
		const oldSrc = "https://assets.test/sessions/user-admin/oldhash.png"
		const newObjectKey = "sessions/user-admin/newhash.png"
		const result = await client.projects.replaceMissingImage({
			id: "project-1",
			newObjectKey,
			oldSrc,
			sessionId: "session-1",
		})
		expect(result).toEqual({
			content: `![Broken board](https://assets.test/${newObjectKey})`,
			src: `https://assets.test/${newObjectKey}`,
		})
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UPDATE_SESSION"])
	})

	test("replaceMissingImage allows re-uploading the exact same content-addressed key", async () => {
		process.env.S3_PUBLIC_URL = "https://assets.test"
		const src = "https://assets.test/sessions/user-admin/oldhash.png"
		projectsState.uploadExists = true
		const result = await client.projects.replaceMissingImage({
			id: "project-1",
			newObjectKey: "sessions/user-admin/oldhash.png",
			oldSrc: src,
			sessionId: "session-1",
		})
		expect(result).toEqual({ content: `![Broken board](${src})`, src })
	})

	test("replaceMissingImage refuses a non-image upload", async () => {
		process.env.S3_PUBLIC_URL = "https://assets.test"
		projectsState.confirmedUpload = { contentType: "video/mp4", folder: "sessions" }
		const err = await capture(() =>
			client.projects.replaceMissingImage({
				id: "project-1",
				newObjectKey: "sessions/user-admin/new.mp4",
				oldSrc: "https://assets.test/sessions/user-admin/oldhash.png",
				sessionId: "session-1",
			}),
		)
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("replaceMissingImage refuses a source that is still in the bucket", async () => {
		process.env.S3_PUBLIC_URL = "https://assets.test"
		projectsState.uploadExists = true
		const err = await capture(() =>
			client.projects.replaceMissingImage({
				id: "project-1",
				newObjectKey: "sessions/user-admin/newhash.png",
				oldSrc: "https://assets.test/sessions/user-admin/oldhash.png",
				sessionId: "session-1",
			}),
		)
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})
})

describe("goal values the update path reads", () => {
	test("the first printer in the catalogue is a valid goal machine", () => {
		expect(PRINTERS[0]?.id).toBeTruthy()
		expect(ParticipantGoal.PRINTER).toBe("PRINTER")
	})
})
