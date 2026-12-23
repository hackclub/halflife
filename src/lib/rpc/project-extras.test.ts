import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { auditState, capture, dbState, feedState, installRpcMocks, orpcCode, profileState } from "./test-mocks"
import { projectsState } from "./test-mocks-projects"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	projectsState.bomLock = null
	projectsState.disputeDuplicate = false
	projectsState.hackatimeNotFound = false
	projectsState.hackatimeWindowMissing = false
	projectsState.hackatimeWindowsOverlap = false
	projectsState.notifyCalls = []
	projectsState.repoBom = {
		lines: [{ link: "https://x.test", name: "Widget", purpose: "p", quantity: 2, unitCostUsd: 10.5, vendor: "v" }],
		path: "bom.csv",
		skipped: [],
	}
	projectsState.repoBomError = null
	profileState.repoReplaces = []
	projectsState.repoSyncFull = {
		enabled: true,
		error: null,
		forge: "github",
		linkedForges: ["github"],
		projectRepo: "https://github.com/x/y",
		repo: "https://github.com/x/y",
		syncedAt: 123,
		syncRepoDiffers: false,
	}
	profileState.identityNeeded = true
	feedState.rateLimited = false
	auditState.entries = []
	dbState.bomAggregate = { count: 1, sortOrder: 3 }
	dbState.bomItemRow = { id: "bom-1", themeProject: { buildStatus: "draft", designStatus: "draft" } }
	dbState.bomItems = [
		{
			id: "bom-1",
			link: null,
			name: "Widget",
			purpose: null,
			quantity: 2,
			unitCostUsd: 10.5,
			updatedAt: new Date("2026-01-01T00:00:00.000Z"),
			vendor: null,
		},
	]
	dbState.createdSessions = []
	dbState.hackatimeClash = null
	dbState.hackatimeFirst = null
	dbState.hackatimeLinkRow = null
	dbState.hackatimeOther = null
	dbState.dispute = null
	dbState.meUser = { hackatimeUserId: "hca-u", id: "user-admin", submissionExtensionUntil: null }
	dbState.projectFull = {
		artifactLinks: [],
		bomTaxShippingUsd: 12.5,
		buildStatus: "draft",
		designStatus: "draft",
		githubRepo: "https://github.com/x/y",
		id: "project-1",
		theme: "PCB",
		title: "Proj",
		userId: "user-admin",
	}
	dbState.projectSubmissions = []
	dbState.submission = { id: "sub-1" }
	dbState.themeProjectRow = null
	dbState.updateCount = 1
})

afterAll(() => {
	mock.restore()
})

const bomBody = {
	link: "https://x.test",
	name: "Widget",
	purpose: "p",
	quantity: 2,
	unitCostUsd: 10.5,
	vendor: "v",
}

describe("bom", () => {
	test("getBom wires item dates to ISO and reports the lock", async () => {
		const result = await client.projects.getBom({ id: "project-1" })
		expect(result.items[0]?.updatedAt).toBe("2026-01-01T00:00:00.000Z")
		expect(result.locked).toBeNull()
		expect(result.taxShippingUsd).toBe(12.5)
	})

	test("addBomItem creates at the next sort order and returns the wired list", async () => {
		const result = await client.projects.addBomItem({ ...bomBody, id: "project-1" })
		expect(result.items[0]?.updatedAt).toBe("2026-01-01T00:00:00.000Z")
		const created = dbState.createdSessions.find(c => "bom" in c)
		expect(created?.bom).toMatchObject({ sortOrder: 4, themeProjectId: "project-1" })
	})

	test("addBomItem refuses a locked list", async () => {
		projectsState.bomLock = "This parts list is final"
		const err = await capture(() => client.projects.addBomItem({ ...bomBody, id: "project-1" }))
		expect(orpcCode(err)).toBe("PHASE_LOCKED")
	})

	test("updateBomItem with nothing to change is refused", async () => {
		const err = await capture(() => client.projects.updateBomItem({ id: "project-1", itemId: "bom-1" }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("updateBomItem and deleteBomItem return the list", async () => {
		expect((await client.projects.updateBomItem({ ...bomBody, id: "project-1", itemId: "bom-1" })).items).toHaveLength(
			1,
		)
		expect((await client.projects.deleteBomItem({ id: "project-1", itemId: "bom-1" })).items).toHaveLength(1)
	})

	test("setBomTaxShipping stores and reports the amount", async () => {
		expect(await client.projects.setBomTaxShipping({ id: "project-1", taxShippingUsd: 7.5 })).toEqual({
			taxShippingUsd: 12.5,
		})
	})

	test("import previews without writing, applies with a re-read, and refuses a missing file", async () => {
		const preview = await client.projects.importBomFromRepo({ apply: false, id: "project-1" })
		expect("applied" in preview && preview.applied).toBe(false)
		expect("existing" in preview && preview.existing).toBe(1)
		expect("lines" in preview ? preview.lines : []).toHaveLength(1)

		const applied = await client.projects.importBomFromRepo({ apply: true, id: "project-1", replace: false })
		expect(applied.imported).toBe(1)
		expect(applied.items).toHaveLength(1)

		projectsState.repoBomError = "No BOM file found in the repo"
		const err = await capture(() => client.projects.importBomFromRepo({ apply: false, id: "project-1" }))
		expect(orpcCode(err)).toBe("UNPROCESSABLE")
	})
})

describe("maker dispute", () => {
	test("disputeReview refuses new disputes because the system is sunset", async () => {
		const err = await capture(() =>
			client.projects.disputeReview({ id: "project-1", note: "please re-look at this", phase: "DESIGN" }),
		)
		expect(orpcCode(err)).toBe("DISPUTES_CLOSED")
		expect(err instanceof Error ? err.message : "").toContain("Disputes are closed")
		expect(auditState.entries).toHaveLength(0)
		expect(projectsState.notifyCalls).toHaveLength(0)
	})

	test("replyToDispute records the reply, including after close; the rate limit refuses", async () => {
		dbState.dispute = {
			resolvedAt: null,
			submission: { id: "sub-1", phase: "DESIGN", themeProject: { theme: "PCB", title: "Proj" } },
		}
		expect(await client.projects.replyToDispute({ body: "hi", disputeId: "dispute-1", id: "project-1" })).toEqual({
			id: "message-1",
		})

		dbState.dispute = {
			resolvedAt: "2026-01-01",
			submission: { id: "sub-1", phase: "DESIGN", themeProject: { theme: "PCB", title: "Proj" } },
		}
		expect(await client.projects.replyToDispute({ body: "hi", disputeId: "dispute-1", id: "project-1" })).toEqual({
			id: "message-1",
		})
		expect(dbState.createdMessages).toHaveLength(2)

		feedState.rateLimited = true
		expect(
			orpcCode(
				await capture(() => client.projects.replyToDispute({ body: "hi", disputeId: "dispute-1", id: "project-1" })),
			),
		).toBe("RATE_LIMITED")
	})
})

describe("hackatime links", () => {
	test("listHackatimeLinks prices the cached totals", async () => {
		dbState.themeProjectRow = {
			hackatimeLinks: [
				{
					cachedAt: "2026-01-01 00:00:00",
					cachedSeconds: 3600,
					hackatimeProject: "proj-a",
					hoursApproved: null,
					id: "link-1",
					lastFetchError: null,
					phase: "DESIGN",
				},
			],
			user: { hackatimeUserId: "hca-u" },
		}
		const result = await client.projects.listHackatimeLinks({ id: "project-1" })
		expect(result.links[0]?.hours).toBe(1)
		expect(result.links[0]?.cachedAt).toBe("2026-01-01T00:00:00.000Z")
	})

	test("linkHackatimeProject creates the link and audits it", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		const result = await client.projects.linkHackatimeProject({
			hackatimeProject: "proj-a",
			id: "project-1",
			phase: "DESIGN",
		})
		expect(result.link.id).toBe("link-1")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_LINK_HACKATIME"])
	})

	test("linkHackatimeProject allows the same project on the other phase", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		dbState.hackatimeFirst = { hackatimeProject: "proj-a", phase: "DESIGN" }
		const result = await client.projects.linkHackatimeProject({
			hackatimeProject: "proj-a",
			id: "project-1",
			phase: "BUILD",
		})
		expect(result.link.id).toBe("link-1")
		expect(result.link.phase).toBe("BUILD")
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_LINK_HACKATIME"])
	})

	test("linkHackatimeProject refuses the same project twice on one phase", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		dbState.hackatimeFirst = { hackatimeProject: "proj-a", phase: "DESIGN" }
		const err = await capture(() =>
			client.projects.linkHackatimeProject({ hackatimeProject: "proj-a", id: "project-1", phase: "DESIGN" }),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
		expect(err instanceof Error ? err.message : "").toContain("already linked to this phase")
	})

	test("linkHackatimeProject allows the other phase when the weeks overlap", async () => {
		// Overlapping windows are no longer a refusal: the shared seconds are measured and taken off BUILD at
		// breakdown time, so linking BUILD second succeeds exactly as it does on disjoint weeks.
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		dbState.hackatimeFirst = { hackatimeProject: "proj-a", phase: "DESIGN" }
		projectsState.hackatimeWindowsOverlap = true
		const result = await client.projects.linkHackatimeProject({
			hackatimeProject: "proj-a",
			id: "project-1",
			phase: "BUILD",
		})
		expect(result.link.id).toBe("link-1")
		expect(result.link.phase).toBe("BUILD")
	})

	test("linkHackatimeProject refuses the other phase when a phase has no week to scope to", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		dbState.hackatimeFirst = { hackatimeProject: "proj-a", phase: "DESIGN" }
		projectsState.hackatimeWindowMissing = true
		const err = await capture(() =>
			client.projects.linkHackatimeProject({ hackatimeProject: "proj-a", id: "project-1", phase: "BUILD" }),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
		expect(err instanceof Error ? err.message : "").toContain("no week to scope its hours to")
	})

	test("linkHackatimeProject still refuses a project linked to another of the maker's projects", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		dbState.hackatimeOther = {
			hackatimeProject: "proj-a",
			themeProject: { theme: "PCB", title: "Other" },
		}
		const err = await capture(() =>
			client.projects.linkHackatimeProject({ hackatimeProject: "proj-a", id: "project-1", phase: "DESIGN" }),
		)
		expect(orpcCode(err)).toBe("CONFLICT")
		expect(err instanceof Error ? err.message : "").toContain('already linked to "Other"')
	})

	test("linkHackatimeProject refuses a name Hackatime does not list", async () => {
		dbState.themeProjectRow = {
			buildStatus: "draft",
			designStatus: "draft",
			theme: "PCB",
			user: { hackatimeUserId: "hca-u" },
			userId: "user-admin",
		}
		projectsState.hackatimeNotFound = true
		const err = await capture(() =>
			client.projects.linkHackatimeProject({ hackatimeProject: "nope", id: "project-1", phase: "DESIGN" }),
		)
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("unlinkHackatimeProject removes the link and audits it", async () => {
		dbState.hackatimeLinkRow = {
			hackatimeProject: "proj-a",
			hoursApproved: null,
			phase: "DESIGN",
			themeProject: { buildStatus: "draft", designStatus: "draft" },
		}
		expect(await client.projects.unlinkHackatimeProject({ id: "project-1", linkId: "link-1" })).toEqual({ ok: true })
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UNLINK_HACKATIME"])
	})

	test("listHackatimeProjects refuses when Hackatime is not linked", async () => {
		dbState.meUser = { hackatimeUserId: null }
		const err = await capture(() => client.projects.listHackatimeProjects({ phase: "DESIGN", projectId: "project-1" }))
		expect(orpcCode(err)).toBe("HACKATIME_NOT_LINKED")
	})
})

describe("repo sync", () => {
	test("getRepoSync lists writable repos from linked forges", async () => {
		const state = await client.projects.getRepoSync({ id: "project-1" })
		expect(state.repos).toHaveLength(1)
		expect(state.reposError).toBeNull()
		expect(state.enabled).toBe(true)
	})

	test("setRepoSync disable audits and returns the state", async () => {
		const state = await client.projects.setRepoSync({ enabled: false, id: "project-1" })
		expect(state.enabled).toBe(true)
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_UPDATE_REPO_SYNC"])
	})

	test("setRepoSync enable without a repo is refused", async () => {
		const err = await capture(() => client.projects.setRepoSync({ enabled: true, id: "project-1" }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("setRepoSync names the files it would replace, and turns on once the maker agrees", async () => {
		profileState.repoReplaces = ["JOURNAL.md"]
		const request = { enabled: true, id: "project-1", repo: "https://github.com/x/y" }
		expect(await client.projects.setRepoSync(request)).toMatchObject({ replaces: ["JOURNAL.md"], synced: false })
		expect(auditState.entries).toEqual([])
		expect(await client.projects.setRepoSync({ ...request, replace: true })).toMatchObject({
			replaces: [],
			synced: true,
		})
		expect(auditState.entries).toHaveLength(1)
	})

	test("syncRepoNow runs the sync and reports synced", async () => {
		const result = await client.projects.syncRepoNow({ id: "project-1" })
		expect(result.synced).toBe(true)
	})

	test("syncRepoNow refuses while the sync is off", async () => {
		projectsState.repoSyncFull = { ...projectsState.repoSyncFull, enabled: false }
		const err = await capture(() => client.projects.syncRepoNow({ id: "project-1" }))
		expect(orpcCode(err)).toBe("CONFLICT")
	})
})
