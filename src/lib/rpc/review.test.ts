import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRouterClient } from "@orpc/server"
import { Role } from "@/lib/permissions"
import {
	adjustState,
	afterState,
	auditState,
	capture,
	claimState,
	dbState,
	disputesState,
	finalizeState,
	guardState,
	installRpcMocks,
	orpcCode,
	telescreenState,
	timelineState,
	unifiedState,
} from "./test-mocks"

installRpcMocks()

const { appRouter } = await import("@/lib/rpc/router")

const client = createRouterClient(appRouter, { context: {} })

beforeEach(() => {
	guardState.refuse = false
	guardState.roles = undefined
	claimState.calls = []
	claimState.result = { expiresAt: new Date("2026-01-01T00:30:00.000Z"), ok: true }
	finalizeState.calls = []
	finalizeState.deferNext = false
	finalizeState.refuseReplacement = false
	finalizeState.reversedPhase = null
	finalizeState.takeBacks = 0
	adjustState.calls = []
	unifiedState.calls = []
	disputesState.calls = []
	timelineState.calls = []
	telescreenState.calls = []
	telescreenState.configured = true
	afterState.count = 0
	auditState.entries = []
	dbState.createdMessages = []
	dbState.createdNotes = []
	dbState.dispute = null
	dbState.noteRow = null
	dbState.project = null
	dbState.review = null
	dbState.standingFlag = null
	dbState.submission = null
	dbState.updatedNotes = []
})

afterAll(() => {
	mock.restore()
})

describe("review procedures", () => {
	test("claim returns the ISO expiry and audits it; a held claim refuses with who holds it", async () => {
		expect(await client.review.claim({ id: "sub-1" })).toEqual({ expiresAt: "2026-01-01T00:30:00.000Z" })
		expect(auditState.entries.map(e => e.action)).toEqual(["REVIEW_CLAIM"])

		claimState.result = {
			expiresAt: new Date("2026-01-01T00:30:00.000Z"),
			heldBy: "user-sam",
			heldByName: "Sam",
			ok: false,
		}
		const err = await capture(() => client.review.claim({ id: "sub-1" }))
		expect(orpcCode(err)).toBe("CLAIMED_BY_OTHER")
		expect(err instanceof Error ? err.message : "").toContain("Sam is reviewing this until")

		claimState.result = { capped: true, ok: false }
		const cappedErr = await capture(() => client.review.claim({ id: "sub-1" }))
		expect(orpcCode(cappedErr)).toBe("CONFLICT")
		expect(cappedErr instanceof Error ? cappedErr.message : "").toContain("already hold 5 live claims")
	})

	test("releaseClaim delegates and audits", async () => {
		expect(await client.review.releaseClaim({ id: "sub-1" })).toEqual({ ok: true })
		expect(claimState.calls).toEqual(["release:sub-1"])
		expect(auditState.entries.map(e => e.action)).toEqual(["REVIEW_RELEASE"])
	})

	test("decide approves through finalizeReview and schedules publishing", async () => {
		const decided = await client.review.decide({ feedback: "great", id: "sub-1", result: "APPROVED", tier: 2 })
		expect("outcome" in decided).toBe(true)
		expect(finalizeState.calls[0]?.result).toBe("APPROVED")
		expect(afterState.count).toBeGreaterThan(0)
	})

	test("decide leaves the old decision standing when its replacement would be refused", async () => {
		const replacement = { feedback: "Better", id: "sub-1", result: "APPROVED", takeBack: true } as const
		finalizeState.refuseReplacement = true
		expect(orpcCode(await capture(() => client.review.decide(replacement)))).toBe("NOT_VERIFIED")
		expect(finalizeState.takeBacks).toBe(0)

		finalizeState.refuseReplacement = false
		await client.review.decide(replacement)
		expect(finalizeState.takeBacks).toBe(1)
	})

	test("decide tells the maker about a paid approval reversed by a replacement that failed", async () => {
		finalizeState.reversedPhase = "DESIGN"
		const silent = await capture(() => client.review.decide({ feedback: "", id: "sub-1", result: "APPROVED" }))
		expect(orpcCode(silent)).toBe("VALIDATION_FAILED")
		expect(finalizeState.calls).toEqual([])

		await client.review.decide({ feedback: "Fix the board", id: "sub-1", result: "RETURNED" })
		expect(finalizeState.calls[0]?.feedback).toContain(
			"The coins and parts grant from that approval have been taken back.",
		)
		expect(finalizeState.calls[0]?.feedback).toContain("Fix the board")
	})

	test("decide defers a build approval made before its design", async () => {
		finalizeState.deferNext = true
		expect(await client.review.decide({ feedback: "great", id: "sub-1", result: "APPROVED" })).toEqual({
			deferred: true,
		})
	})

	test("decide refuses a grant override without MANAGE_CREDIT before finalizing", async () => {
		guardState.roles = [Role.REVIEWER]
		const err = await capture(() =>
			client.review.decide({ feedback: "great", grantUsdOverride: 100, id: "sub-1", result: "APPROVED" }),
		)
		expect(orpcCode(err)).toBe("FORBIDDEN")
		expect(finalizeState.calls).toEqual([])
	})

	test("decide validation rejects a return with no feedback", async () => {
		const err = await capture(() => client.review.decide({ feedback: "", id: "sub-1", result: "RETURNED" }))
		expect(err).not.toBeNull()
		expect(finalizeState.calls).toEqual([])
	})

	test("adjustHours re-pays through the library and returns the new total", async () => {
		const adjusted = await client.review.adjustHours({
			entries: [{ hoursApproved: 2, id: "session-1" }],
			id: "sub-1",
		})
		expect(adjusted).toEqual({ approvedHours: 5, unrecovered: 1 })
		expect(adjustState.calls[0]?.options).toMatchObject({ canExceedClaim: true })
	})

	test("addNote refuses your own ship, accepts a note, and refuses a second standing flag", async () => {
		const own = { id: "sub-1", themeProject: { deletedAt: null, id: "project-1", userId: "user-admin" } }
		dbState.submission = own
		const refused = await capture(() => client.review.addNote({ body: "hi", flag: false, submissionId: "sub-1" }))
		expect(orpcCode(refused)).toBe("NOT_FOUND")

		dbState.submission = { id: "sub-1", themeProject: { deletedAt: null, id: "project-1", userId: "maker-1" } }
		expect(await client.review.addNote({ body: "hi", flag: false, submissionId: "sub-1" })).toEqual({ id: "note-1" })
		expect(dbState.createdNotes[0]?.makerId).toBe("maker-1")

		dbState.standingFlag = { id: "note-9" }
		const conflict = await capture(() => client.review.addNote({ body: "hi", flag: true, submissionId: "sub-1" }))
		expect(orpcCode(conflict)).toBe("CONFLICT")
	})

	test("removeNote clears a caller's own flag and refuses a missing note", async () => {
		dbState.noteRow = { authorId: "user-admin", clearedAt: null, flag: true }
		expect(await client.review.removeNote({ id: "note-1" })).toEqual({ id: "note-1" })
		dbState.noteRow = null
		const err = await capture(() => client.review.removeNote({ id: "note-1" }))
		expect(orpcCode(err)).toBe("NOT_FOUND")
	})

	test("saveUnified delegates with the caller's id", async () => {
		expect(
			await client.review.saveUnified({ approve: true, fields: { a: "b" }, id: "review-1", screenshots: [] }),
		).toEqual({ sent: true })
		expect(unifiedState.calls).toEqual([
			{ adminId: "user-admin", data: { approve: true, fields: { a: "b" }, screenshots: [] }, id: "review-1" },
		])
	})

	test("overrideDecision refuses your own project and accepts a reopen of someone else's", async () => {
		dbState.project = { userId: "user-admin" }
		const refused = await capture(() =>
			client.review.overrideDecision({ action: "reopen", id: "project-1", phase: "DESIGN", reason: "redo" }),
		)
		expect(orpcCode(refused)).toBe("FORBIDDEN")

		dbState.project = { userId: "maker-1" }
		expect(
			await client.review.overrideDecision({ action: "reopen", id: "project-1", phase: "DESIGN", reason: "redo" }),
		).toEqual({ ok: true })

		const misuse = await capture(() =>
			client.review.overrideDecision({
				action: "reopen",
				grant: "keep",
				id: "project-1",
				phase: "DESIGN",
				reason: "redo",
			}),
		)
		expect(orpcCode(misuse)).toBe("VALIDATION_FAILED")
	})

	test("replyToDispute records a reply on a closed dispute", async () => {
		dbState.dispute = {
			resolvedAt: "2026-01-01",
			submission: { phase: "DESIGN", themeProjectId: "project-1" },
		}
		expect(await client.review.replyToDispute({ body: "hi", id: "dispute-1" })).toEqual({ id: "message-1" })
		expect(dbState.createdMessages).toHaveLength(1)
	})

	test("closeDispute and sendDisputeBack delegate, with the admin exemption for the default admin caller", async () => {
		expect(await client.review.closeDispute({ id: "dispute-1" })).toEqual({ resolved: true })
		expect(await client.review.sendDisputeBack({ id: "dispute-1" })).toEqual({ sentBack: true })
		expect(disputesState.calls).toEqual([
			{ action: "close", id: "dispute-1", isAdmin: true, outcome: "stood" },
			{ action: "sendBack", id: "dispute-1", isAdmin: true },
		])
	})

	test("closeDispute passes a non-admin reviewer through without the admin exemption", async () => {
		guardState.roles = [Role.REVIEWER]
		expect(await client.review.closeDispute({ id: "dispute-1" })).toEqual({ resolved: true })
		expect(disputesState.calls).toEqual([{ action: "close", id: "dispute-1", isAdmin: false, outcome: "stood" }])
	})

	test("returnDisputeForChanges delegates with the reason", async () => {
		expect(await client.review.returnDisputeForChanges({ id: "dispute-1", reason: "Fix the BOM photo" })).toEqual({
			returned: true,
		})
		expect(disputesState.calls).toEqual([
			{ action: "return", id: "dispute-1", isAdmin: true, reason: "Fix the BOM photo" },
		])
	})

	test("addTimelineComment and removeTimelineComment delegate", async () => {
		expect(
			await client.review.addTimelineComment({ body: "Check the BOM", targetId: "review-1", targetKind: "DECISION" }),
		).toEqual({ id: "comment-1" })
		expect(await client.review.removeTimelineComment({ id: "comment-1" })).toEqual({ id: "comment-1" })
		expect(timelineState.calls).toEqual([
			{ action: "add", body: "Check the BOM", targetId: "review-1", targetKind: "DECISION" },
			{ action: "remove", id: "comment-1", isAdmin: true },
		])
	})

	test("closeDispute passes a superseded outcome through", async () => {
		expect(await client.review.closeDispute({ id: "dispute-1", outcome: "superseded" })).toEqual({ resolved: true })
		expect(disputesState.calls).toEqual([{ action: "close", id: "dispute-1", isAdmin: true, outcome: "superseded" }])
	})

	test("robertAction sends for another's ship and refuses an outcome from a non-admin", async () => {
		dbState.submission = {
			themeProject: { deletedAt: null, id: "project-1", userId: "maker-1" },
			themeProjectId: "project-1",
		}
		expect(await client.review.robertAction({ action: "send", id: "sub-1" })).toEqual({ ok: true })
		expect(telescreenState.calls).toEqual(["submit:project-1"])

		guardState.roles = [Role.REVIEWER]
		const err = await capture(() => client.review.robertAction({ action: "outcome", id: "sub-1", status: "approved" }))
		expect(orpcCode(err)).toBe("FORBIDDEN")
	})

	test("sporkAction marks a verdict and queues a run", async () => {
		dbState.submission = {
			themeProject: { deletedAt: null, id: "project-1", userId: "maker-1" },
			themeProjectId: "project-1",
		}
		expect(await client.review.sporkAction({ action: "verdict", id: "sub-1", verdict: "real" })).toEqual({ ok: true })
		expect(await client.review.sporkAction({ action: "run", id: "sub-1" })).toEqual({ queued: true })
		expect(telescreenState.calls).toEqual(["verdict:project-1:real"])
	})

	test("saveSessionHours validation rejects an empty batch before the handler", async () => {
		const err = await capture(() => client.review.saveSessionHours({ decisions: [] }))
		expect(err).not.toBeNull()
	})
})
