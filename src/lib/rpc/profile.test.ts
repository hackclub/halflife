import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { PRINTERS } from "@/lib/config/printers"
import { ParticipantGoal } from "@/lib/enums"
import { auditState, capture, dbState, installRpcMocks, orpcCode, profileState } from "./test-mocks"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	profileState.addressNeeded = false
	profileState.identityNeeded = true
	profileState.noEmail = false
	profileState.npsState = { score: 7, textsDone: false }
	profileState.npsSkipped = false
	profileState.npsWrites = []
	profileState.onboardingRaw = { reached: 2 }
	profileState.repoSyncCalls = []
	profileState.resetCalls = []
	profileState.signupResult = { ok: true, referralCode: "ABC123" }
	profileState.submitCalls = []
	profileState.submitResult = {
		completed: false,
		repoRequest: null,
		state: { project: { id: "project-1" }, reached: 3 },
		touchedProject: false,
	}
	profileState.weekBlocked = false
	auditState.entries = []
	dbState.meUser = {
		email: "viewer@example.test",
		hackatimeUserId: "hca-1",
		id: "user-admin",
		image: "raw-image",
		name: "Viewer",
		participantGoal: "FULL_FUNDING",
		printerGoalId: null,
		slackId: "USLACK",
		submissionExtensionUntil: "2026-02-01 00:00:00",
		verificationStatus: "verified",
	}
	dbState.userUpdates = []
})

afterAll(() => {
	mock.restore()
})

describe("me.get", () => {
	test("returns the viewer with a wire ISO extension date and the earned credit", async () => {
		const me = await client.me.get()
		expect(me.user?.hackatimeLinked).toBe(true)
		expect(me.user?.image).toBe("https://avatar.test/me.png")
		expect(me.user?.submissionExtensionUntil).toBe("2026-02-01T00:00:00.000Z")
		expect(me.credit.earned).toBe(42)
		expect(me.printer).toMatchObject({ qualified: true })
	})

	test("a missing user row reads as a null user, as the route returned", async () => {
		dbState.meUser = null
		expect((await client.me.get()).user).toBeNull()
	})
})

describe("timezone and reminders", () => {
	test("setTimezone stores a known zone and refuses an unknown one", async () => {
		expect(await client.me.setTimezone({ timezone: "Europe/London" })).toEqual({ timezone: "Europe/London" })
		expect(dbState.userUpdates).toEqual([{ timezone: "Europe/London" }])

		const err = await capture(() => client.me.setTimezone({ timezone: "Mars/Olympus" }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})

	test("identity and shipping needed pass the library answers through", async () => {
		expect(await client.me.identityNeeded()).toEqual({ needed: true })
		expect(await client.me.shippingAddressNeeded()).toEqual({ needed: false })
		profileState.addressNeeded = true
		expect(await client.me.shippingAddressNeeded()).toEqual({ needed: true })
	})
})

describe("nps", () => {
	test("npsState passes a scored state and a skipped state through unchanged", async () => {
		expect(await client.me.npsState()).toEqual({ score: 7, textsDone: false })
		profileState.npsState = { skipped: "unconfigured" }
		expect(await client.me.npsState()).toEqual({ score: null, skipped: "unconfigured", textsDone: true })
	})

	test("submitNps saves what was given, and a skip refuses UNAVAILABLE", async () => {
		expect(await client.me.submitNps({ howLikelyRecommend: 9 })).toEqual({ saved: true })
		expect(await client.me.submitNps({ howDoingWell: "The trail is great" })).toEqual({ saved: true })
		expect(profileState.npsWrites).toEqual([
			{ data: { howLikelyRecommend: 9 }, userId: "user-admin" },
			{ data: { howDoingWell: "The trail is great" }, userId: "user-admin" },
		])

		profileState.npsSkipped = true
		const err = await capture(() => client.me.submitNps({ howLikelyRecommend: 9 }))
		expect(orpcCode(err)).toBe("UNAVAILABLE")
	})
})

describe("referralLink", () => {
	test("builds the landing link from the assigned code", async () => {
		const { link } = await client.me.referralLink()
		expect(link.endsWith("/?ref=ABC123")).toBe(true)
	})

	test("no email refuses UNPROCESSABLE, no code refuses UNAVAILABLE", async () => {
		profileState.noEmail = true
		expect(orpcCode(await capture(() => client.me.referralLink()))).toBe("UNPROCESSABLE")

		profileState.noEmail = false
		profileState.signupResult = { ok: false }
		expect(orpcCode(await capture(() => client.me.referralLink()))).toBe("UNAVAILABLE")
	})
})

describe("setGoal", () => {
	test("a printer goal audits the machine and the goal, and reports the machine", async () => {
		const printerId = PRINTERS[0]?.id ?? ""
		const result = await client.me.setGoal({ goal: ParticipantGoal.PRINTER, printerGoalId: printerId })
		expect(result).toEqual({ participantGoal: ParticipantGoal.PRINTER, printerGoalId: printerId })
		expect(dbState.userUpdates).toEqual([{ participantGoal: ParticipantGoal.PRINTER, printerGoalId: printerId }])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_SET_PRINTER_GOAL", "USER_SET_PARTICIPANT_GOAL"])
	})

	test("a funding goal leaves the stored printer in place and reports it", async () => {
		dbState.meUser = { participantGoal: "PRINTER", printerGoalId: "stored-printer" }
		const result = await client.me.setGoal({ goal: ParticipantGoal.FULL_FUNDING })
		expect(result.printerGoalId).toBe("stored-printer")
		expect(dbState.userUpdates).toEqual([{ participantGoal: ParticipantGoal.FULL_FUNDING }])
		expect(auditState.entries.map(e => e.action)).toEqual(["USER_SET_PARTICIPANT_GOAL"])
	})

	test("a printer goal with no machine is refused", async () => {
		const err = await capture(() => client.me.setGoal({ goal: ParticipantGoal.PRINTER }))
		expect(orpcCode(err)).toBe("VALIDATION_FAILED")
	})
})

describe("onboarding procedures", () => {
	test("getState wraps the canonical view", async () => {
		expect((await client.onboarding.getState()).onboarding.reached).toBe(2)
	})

	test("submitStep submits and returns the next view, scheduling the deferred audit", async () => {
		const result = await client.onboarding.submitStep({ starterProjectId: null, step: "week" })
		expect(result.onboarding.reached).toBe(3)
		expect(profileState.submitCalls).toEqual([{ step: { starterProjectId: null, step: "week" }, userId: "user-admin" }])
	})

	test("a week that has not started refuses before any step is submitted", async () => {
		profileState.weekBlocked = true
		const err = await capture(() => client.onboarding.submitStep({ starterProjectId: null, step: "week" }))
		expect(orpcCode(err)).toBe("WEEK_NOT_STARTED")
		expect(profileState.submitCalls).toEqual([])
	})

	test("reset clears the caller's own onboarding and returns the fresh view", async () => {
		expect((await client.onboarding.reset()).onboarding.reached).toBe(2)
		expect(profileState.resetCalls).toEqual(["user-admin"])
	})
})

describe("the HTTP handler for profile reads", () => {
	const handler = new RPCHandler(appRouter, { errorStatuses: {} })

	test("a no-input procedure answers an empty JSON body", async () => {
		const request = new Request("http://localhost/api/rpc/me/identityNeeded", {
			body: "{}",
			headers: { "content-type": "application/json" },
			method: "POST",
		})
		const { matched, response } = await handler.handle(request, { context: { request }, prefix: "/api/rpc" })
		expect(matched).toBe(true)
		expect(response?.status).toBe(200)
		expect(await response?.text()).toContain('"needed":true')
	})
})
