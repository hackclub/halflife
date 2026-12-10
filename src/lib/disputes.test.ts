import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { HttpError } from "@/lib/errors"

/**
 * `closeDispute` driven against a stand-in database: the chain each model method returns is the smallest one the
 * endings walk, and whether `include` was called is what tells the two `whereUnique` reads apart –
 * `assertUninvolved` reads the dispute row itself, `disputedPhase` reads it with its submission included.
 */

const state = {
	audits: [] as unknown[],
	closed: 0,
	closedOutcome: null as string | null,
	decidedByDecider: false,
	disputeUserId: "maker-1",
	phaseStatus: "in_review",
}

interface FakeChain {
	first(): Promise<unknown>
	include(): FakeChain
	select(): FakeChain
	updateAndCount(values?: { outcome?: string }): Promise<number>
	where(): FakeChain
}

function fakeChain(first: (included: boolean) => unknown): FakeChain {
	let included = false
	const chain: FakeChain = {
		first: () => Promise.resolve(first(included)),
		include: () => {
			included = true
			return chain
		},
		select: () => chain,
		updateAndCount: values => {
			state.closed++
			state.closedOutcome = values?.outcome ?? null
			return Promise.resolve(1)
		},
		where: () => chain,
	}
	return chain
}

void mock.module("@/lib/prisma8", () => ({
	default: {
		orm: {
			public: {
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
					whereUnique: () =>
						fakeChain(() => ({ buildStatus: state.phaseStatus, designStatus: state.phaseStatus })),
				},
			},
		},
		transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({}),
	},
}))

void mock.module("@/lib/audit", () => ({
	AuditAction: { ADMIN_RESOLVE_DISPUTE: "ADMIN_RESOLVE_DISPUTE" },
	logAudit: (row: unknown) => {
		state.audits.push(row)
		return Promise.resolve()
	},
}))

void mock.module("@/lib/airtable/dispute-sync", () => ({
	mirrorDisputeToYsws: () => Promise.resolve(),
}))

void mock.module("@/lib/airtable/review-decision", () => ({
	mirrorReviewDecision: () => Promise.resolve(),
}))

const { closeDispute } = await import("@/lib/disputes")

async function capture(fn: () => Promise<unknown>): Promise<unknown> {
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
	state.phaseStatus = "in_review"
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
			expect(err?.message).toBe(
				"This phase still carries the disputed decision, so it cannot be closed as superseded",
			)
			expect(state.closed).toBe(0)
		})
})
