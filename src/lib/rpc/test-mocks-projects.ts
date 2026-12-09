import { mock } from "bun:test"
import { dbState, programState } from "./test-mocks"

/**
 * The projects-slice mocks: provisioning, submissions and their propagations, repo sync/checks, and the program gates the project handlers read.
 *
 * Split from `test-mocks` to keep both files reviewable. The state objects it records into (`projectsState` below, plus `dbState`/`programState` from the core module) are read by the factories at call time, never at module-evaluation time, so the circular import with the core module is safe.
 */

export const projectsState = {
	analyticsCalls: [] as string[],
	blocked: null as string | null,
	checkResult: {
		canSubmit: true,
		checkedAt: "2026-01-01T00:00:00.000Z",
		checks: [{ blocking: true, detail: "ok", key: "readme", label: "README", status: "pass" }],
		repo: "https://github.com/x/y",
		unavailable: false,
	} as { [_: string]: unknown },
	ensureCalls: [] as { [_: string]: unknown }[],
	propagateCalls: [] as string[],
	repoSyncCalls: [] as string[],
	repoSyncState: { repo: "https://github.com/x/y", syncRepoDiffers: true } as { [_: string]: unknown },
	submission: {
		fundingCapUsd: null,
		fundingDeclined: false,
		id: "sub-1",
		noMicrocontroller: false,
		partialFundingAccepted: false,
		requestedBomUsd: null,
		scheduledWeek: 1,
	} as { [_: string]: unknown },
	submitCalls: [] as { [_: string]: unknown }[],
	unsubmitCalls: [] as { [_: string]: unknown }[],
	warmupCalls: [] as { [_: string]: unknown }[],
	warmupOpen: true,
}

/** Register the projects-slice mocks. Called by `installRpcMocks`. */
export function installProjectsMocks(): void {
	void mock.module("@/lib/provisioning", () => ({
		createWarmupProject: (input: { [_: string]: unknown }) => {
			projectsState.warmupCalls.push(input)
			return Promise.resolve({ id: "warmup-1" })
		},
		ensureThemeProject: (userId: string) => {
			projectsState.ensureCalls.push({ userId })
			return Promise.resolve({ id: "project-1" })
		},
	}))
	void mock.module("@/lib/airtable/sync", () => ({
		removeSubmissionFromYsws: () => Promise.resolve(),
		syncProjectCoverToYsws: () => Promise.resolve(),
	}))
	void mock.module("@/lib/airtable/loops", () => ({
		syncLoopsWeekSubmitted: () => Promise.resolve(),
	}))
	void mock.module("@/lib/side-effects", () => ({
		trackSideEffect: () => Promise.resolve(),
	}))
	void mock.module("@/lib/config/onboarding", () => ({
		starterProjectsFor: () => [{ id: "starter-1" }],
	}))
	void mock.module("@/lib/project-delete", () => ({
		deleteBlockReason: () => Promise.resolve(projectsState.blocked),
	}))
	void mock.module("@/lib/streak", () => ({
		recomputeStreak: () => Promise.resolve(),
	}))
	void mock.module("@/lib/repo-checks", () => ({
		checkRepo: () => Promise.resolve(projectsState.checkResult),
	}))
	void mock.module("@/lib/bom", () => ({
		listBom: () => Promise.resolve([]),
	}))
	void mock.module("@/lib/bom-gaps", () => ({
		bomGapCheck: () => null,
		bomGaps: () => [],
	}))
	void mock.module("@/lib/submissions", () => ({
		stampSessionTiming: () => Promise.resolve({ weekNumber: 1 }),
		submitPhase: (...args: unknown[]) => {
			projectsState.submitCalls.push({ args })
			return Promise.resolve(projectsState.submission)
		},
		unsubmitPhase: (...args: unknown[]) => {
			projectsState.unsubmitCalls.push({ args })
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/submit-effects", () => ({
		propagateSubmission: () => {
			projectsState.propagateCalls.push("submit")
		},
	}))
	void mock.module("@/lib/withdraw-effects", () => ({
		propagateWithdrawal: () => {
			projectsState.propagateCalls.push("withdraw")
		},
	}))
	void mock.module("@/lib/uploads/confirmed", () => ({
		requireConfirmedUpload: () => Promise.resolve({}),
		requireConfirmedUploads: () => Promise.resolve(new Map()),
	}))
	void mock.module("@/lib/uploads/r2", () => ({
		isOwnedKey: () => true,
		publicUrlFor: () => null,
	}))
	void mock.module("@/lib/lapse", () => ({
		verifyOwnTimelapses: () => Promise.resolve([]),
	}))
	void mock.module("@/lib/session-timelapses", () => ({
		reconcileSessionTimelapses: () => Promise.resolve(),
	}))
	void mock.module("@/lib/locks", () => ({
		lockKey: () => Promise.resolve(),
	}))
	void mock.module("@/lib/hours", () => ({
		refreshOverlap: () => Promise.resolve(),
	}))
	void mock.module("@/lib/warmup", () => ({
		warmupCreationWindow: () => Promise.resolve({ closesOn: "2026-02-01", open: projectsState.warmupOpen }),
		warmupPhaseOf: (project: { warmupPhase?: string }) => project.warmupPhase ?? "DESIGN",
	}))
}
