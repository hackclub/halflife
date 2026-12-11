import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { HttpError } from "@/lib/errors"

/**
 * `closeDispute` and `returnDisputedPhaseForChanges` driven against a stand-in database: the chain each model method returns is the smallest one the
 * endings walk, and whether `include` was called is what tells the two `whereUnique` reads apart –
 * `assertUninvolved` reads the dispute row itself, `disputedPhase` reads it with its submission included.
 */

const state = {
	audits: [] as unknown[],
	closed: 0,
	closedOutcome: null as string | null,
	decidedByDecider: false,
	disputeUserId: "maker-1",
	latestId: undefined as string | undefined,
	mirrors: 0,
	notices: [] as unknown[],
	openDisputes: [] as { id: string }[],
	phaseStatus: "in_review",
	updateResult: 1,
	updates: [] as unknown[],
}

interface FakeChain {
	all(): Promise<{ id: string }[]>
	first(): Promise<unknown>
	include(): FakeChain
	orderBy(): FakeChain
	select(): FakeChain
	updateAndCount(values?: { outcome?: string }): Promise<number>
	where(): FakeChain
}

function fakeChain(first: (included: boolean) => unknown): FakeChain {
	let included = false
	const chain: FakeChain = {
		all: () => Promise.resolve(state.openDisputes),
		first: () => Promise.resolve(first(included)),
		include: () => {
			included = true
			return chain
		},
		orderBy: () => chain,
		select: () => chain,
		updateAndCount: values => {
			state.closed++
			state.closedOutcome = values?.outcome ?? null
			state.updates.push(values ?? {})
			return Promise.resolve(state.updateResult)
		},
		where: () => chain,
	}
	return chain
}

void mock.module("@/lib/prisma8", () => {
	const publicModels = {
		PhaseSubmission: {
			where: () => fakeChain(() => ({ id: state.latestId })),
		},
		ReviewDispute: {
			where: () => fakeChain(() => null),
			whereUnique: () =>
				fakeChain(included =>
					included
						? { submission: { phase: "DESIGN", themeProjectId: "project-1" } }
						: { submissionId: "submission-1", userId: state.disputeUserId },
				),
		},
		SubmissionReview: {
			where: () => fakeChain(() => (state.decidedByDecider ? { id: "review-1" } : null)),
		},
		ThemeProject: {
			where: () => fakeChain(() => null),
			whereUnique: () =>
				fakeChain(() => ({
					buildStatus: state.phaseStatus,
					designStatus: state.phaseStatus,
					submissionExtensionUntil: null,
				})),
		},
	}
	return {
		default: {
			orm: { public: publicModels },
			transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({ orm: { public: publicModels } }),
		},
		// review-claims, also in this graph, imports it by name.
		isUniqueViolation: (error: unknown) =>
			typeof error === "object" && error !== null && "sqlState" in error && error.sqlState === "23505",
	}
})

void mock.module("@/lib/audit", () => ({
	AuditAction: { ADMIN_RESOLVE_DISPUTE: "ADMIN_RESOLVE_DISPUTE" },
	logAudit: (row: unknown) => {
		state.audits.push(row)
		return Promise.resolve()
	},
	// The dispute endings reach grant-card-state through review-reversal, which imports these by name: a mock that omits them fails ESM linking on a strict runtime even though this file never calls them.
	logAuditTx: (_tx: unknown, row: unknown) => {
		state.audits.push(row)
		return Promise.resolve()
	},
	requestInfo: () => Promise.resolve({ ip: null, userAgent: null }),
}))

void mock.module("@/lib/airtable/dispute-sync", () => ({
	mirrorDisputeToYsws: () => {
		state.mirrors++
		return Promise.resolve()
	},
}))

void mock.module("@/lib/airtable/review-decision", () => ({
	mirrorReviewDecision: () => Promise.resolve(),
}))

void mock.module("@/lib/currency", () => ({
	lockUserCredit: () => Promise.resolve(),
	reconcileGrant: () => Promise.resolve(),
}))

void mock.module("@/lib/notifications", () => ({
	notifyReviewOutcome: (notice: unknown) => {
		state.notices.push(notice)
		return Promise.resolve()
	},
}))

const { closeDispute, returnDisputedPhaseForChanges, supersedeOpenDisputesOnApproval } = await import("@/lib/disputes")

async function capture<T>(fn: () => Promise<T>): Promise<unknown> {
	try {
		await fn()
	} catch (err) {
		return err
	}
	return null
}

function refusal(err: unknown): HttpError | null {
	return err instanceof HttpError ? err : null
}

beforeEach(() => {
	state.audits = []
	state.closed = 0
	state.closedOutcome = null
	state.decidedByDecider = false
	state.disputeUserId = "maker-1"
	state.latestId = undefined
	state.mirrors = 0
	state.notices = []
	state.openDisputes = []
	state.phaseStatus = "in_review"
	state.updates = []
	state.updateResult = 1
})

afterAll(() => {
	mock.restore()
})

describe("closeDispute involvement check", () => {
	test("a reviewer who made the disputed decision cannot settle it", async () => {
		state.decidedByDecider = true
		const err = refusal(await capture(() => closeDispute("dispute-1", "reviewer-1", "reviewer@example.com")))
		expect(err?.code).toBe("FORBIDDEN")
		expect(err?.message).toBe("You cannot settle a dispute about your own decision")
		expect(state.closed).toBe(0)
	})

	test("an admin who made the disputed decision can settle it", async () => {
		state.decidedByDecider = true
		await closeDispute("dispute-1", "admin-1", "admin@example.com", true)
		expect(state.closed).toBe(1)
		expect(state.audits).toHaveLength(1)
	})

	test("nobody can settle a dispute they filed, admin included", async () => {
		state.disputeUserId = "admin-1"
		const err = refusal(await capture(() => closeDispute("dispute-1", "admin-1", "admin@example.com", true)))
		expect(err?.code).toBe("FORBIDDEN")
		expect(err?.message).toBe("You cannot settle your own dispute")
		expect(state.closed).toBe(0)
	})

	test("an uninvolved reviewer can settle it", async () => {
		await closeDispute("dispute-1", "reviewer-1", "reviewer@example.com")
		expect(state.closed).toBe(1)
		expect(state.closedOutcome).toBe("stood")
	})

	test("a superseded close lands when the phase is in review again", async () => {
		await closeDispute("dispute-1", "reviewer-1", "reviewer@example.com", false, "superseded")
		expect(state.closed).toBe(1)
		expect(state.closedOutcome).toBe("superseded")
	})

	test("a superseded close lands when the phase has since been approved", async () => {
		state.phaseStatus = "approved"
		await closeDispute("dispute-1", "reviewer-1", "reviewer@example.com", false, "superseded")
		expect(state.closed).toBe(1)
		expect(state.closedOutcome).toBe("superseded")
	})

	for (const status of ["update_requested", "rejected"] as const)
		test(`a superseded close is refused while the phase still carries the decision (${status})`, async () => {
			state.phaseStatus = status
			const err = refusal(
				await capture(() => closeDispute("dispute-1", "reviewer-1", "reviewer@example.com", false, "superseded")),
			)
			expect(err?.code).toBe("CONFLICT")
			expect(err?.message).toBe("This phase still carries the disputed decision, so it cannot be closed as superseded")
			expect(state.closed).toBe(0)
		})
})

describe("returnDisputedPhaseForChanges", () => {
	test("returns a rejected phase for changes and closes the dispute as returned", async () => {
		state.phaseStatus = "rejected"
		await returnDisputedPhaseForChanges(
			"dispute-1",
			"reviewer-1",
			"reviewer@example.com",
			"Fix the BOM photo and resubmit",
		)
		expect(state.updates).toHaveLength(2)
		expect(state.updates[0]).toMatchObject({
			designReviewComments: "Fix the BOM photo and resubmit",
			designStatus: "update_requested",
		})
		expect(state.updates[1]).toMatchObject({ outcome: "returned" })
		expect(state.notices).toEqual([
			{ note: "Fix the BOM photo and resubmit", phase: "DESIGN", result: "RETURNED", themeProjectId: "project-1" },
		])
		expect(state.audits[0]).toMatchObject({ metadata: { outcome: "returned", phase: "DESIGN" } })
	})

	test("is refused once the phase has already been returned", async () => {
		state.phaseStatus = "update_requested"
		const err = refusal(
			await capture(() => returnDisputedPhaseForChanges("dispute-1", "reviewer-1", "reviewer@example.com", "Fix it")),
		)
		expect(err?.code).toBe("CONFLICT")
		expect(err?.message).toBe("Only a rejected phase can be returned for changes from a dispute")
		expect(state.updates).toHaveLength(0)
		expect(state.notices).toHaveLength(0)
	})

	test("is refused once the maker has resubmitted since the disputed hand-in", async () => {
		state.phaseStatus = "rejected"
		state.latestId = "submission-2"
		const err = refusal(
			await capture(() => returnDisputedPhaseForChanges("dispute-1", "reviewer-1", "reviewer@example.com", "Fix it")),
		)
		expect(err?.code).toBe("CONFLICT")
		expect(err?.message).toBe("The maker has resubmitted since, so there is nothing to return")
		expect(state.updates).toHaveLength(0)
	})

	test("a reviewer who made the disputed decision cannot return it", async () => {
		state.phaseStatus = "rejected"
		state.decidedByDecider = true
		const err = refusal(
			await capture(() => returnDisputedPhaseForChanges("dispute-1", "reviewer-1", "reviewer@example.com", "Fix it")),
		)
		expect(err?.code).toBe("FORBIDDEN")
		expect(err?.message).toBe("You cannot settle a dispute about your own decision")
		expect(state.updates).toHaveLength(0)
	})
})

describe("supersedeOpenDisputesOnApproval", () => {
	test("closes every open dispute on the approved phase as superseded, by the system", async () => {
		state.phaseStatus = "approved"
		state.openDisputes = [{ id: "dispute-1" }, { id: "dispute-2" }]
		expect(await supersedeOpenDisputesOnApproval("project-1", "DESIGN")).toBe(2)
		expect(state.closed).toBe(2)
		expect(state.closedOutcome).toBe("superseded")
		expect(state.updates[0]).toMatchObject({ outcome: "superseded", resolvedById: null })
		expect(state.audits).toHaveLength(2)
		expect(state.audits[0]).toMatchObject({
			actorId: null,
			metadata: { automatic: true, outcome: "superseded", phase: "DESIGN" },
		})
		expect(state.mirrors).toBe(1)
	})

	test("does nothing while the phase is not approved", async () => {
		state.openDisputes = [{ id: "dispute-1" }]
		expect(await supersedeOpenDisputesOnApproval("project-1", "DESIGN")).toBe(0)
		expect(state.closed).toBe(0)
		expect(state.audits).toHaveLength(0)
		expect(state.mirrors).toBe(0)
	})

	test("skips a dispute settled meanwhile instead of failing", async () => {
		state.phaseStatus = "approved"
		state.openDisputes = [{ id: "dispute-1" }]
		state.updateResult = 0
		expect(await supersedeOpenDisputesOnApproval("project-1", "DESIGN")).toBe(0)
		expect(state.audits).toHaveLength(0)
		expect(state.mirrors).toBe(0)
	})
})
