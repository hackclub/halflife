import { mock } from "bun:test"
import { HttpError } from "@/lib/errors"
import { dbState, shopState } from "./test-mocks"

/**
 * The projects-slice mocks: provisioning, submissions and their propagations, repo sync/checks, and the program gates the project handlers read.
 *
 * Split from `test-mocks` to keep both files reviewable. The state objects it records into (`projectsState` below, plus `dbState`/`programState` from the core module) are read by the factories at call time, never at module-evaluation time, so the circular import with the core module is safe.
 */

export const projectsState = {
	airtableSkipped: false,
	analyticsCalls: [] as string[],
	blocked: null as string | null,
	bomLock: null as string | null,
	checkResult: {
		canSubmit: true,
		checkedAt: "2026-01-01T00:00:00.000Z",
		checks: [{ blocking: true, detail: "ok", key: "readme", label: "README", status: "pass" }],
		repo: "https://github.com/x/y",
		unavailable: false,
	} as { [_: string]: unknown },
	disputeDuplicate: false,
	ensureCalls: [] as { [_: string]: unknown }[],
	hackatimeNotFound: false,
	notifyCalls: [] as string[],
	propagateCalls: [] as string[],
	repoBom: { lines: [], path: "bom.csv", skipped: [] } as { [_: string]: unknown },
	repoBomError: null as string | null,
	repoSyncCalls: [] as string[],
	repoSyncFull: {
		enabled: true,
		error: null,
		forge: "github",
		linkedForges: ["github"],
		projectRepo: "https://github.com/x/y",
		repo: "https://github.com/x/y",
		syncedAt: 123,
		syncRepoDiffers: false,
	} as { [_: string]: unknown },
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
		syncSubmissionToYsws: () =>
			Promise.resolve(projectsState.airtableSkipped ? { skipped: "unconfigured" } : { ok: true }),
	}))
	void mock.module("@/lib/airtable/loops", () => ({
		syncLoopsWeekSubmitted: () => Promise.resolve(),
	}))
	void mock.module("@/lib/side-effects", () => ({
		trackSideEffect: (_kind: unknown, _meta: unknown, fn: () => Promise<unknown>) => Promise.resolve(fn()),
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
		withdrawFromReview: (...args: unknown[]) => {
			projectsState.unsubmitCalls.push({ args })
			return Promise.resolve({ userId: "maker-1" })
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
	void mock.module("@/lib/bom", () => ({
		bomData: (input: unknown) => input,
		bomLockReason: () => projectsState.bomLock,
		listBom: () => Promise.resolve(dbState.bomItems),
		MAX_BOM_ITEMS: 80,
		syncBomToAirtable: () => Promise.resolve(),
	}))
	void mock.module("@/lib/bom-import", () => ({
		readRepoBom: () =>
			Promise.resolve(projectsState.repoBomError ? { error: projectsState.repoBomError } : projectsState.repoBom),
	}))
	void mock.module("@/lib/airtable/dispute-sync", () => ({
		mirrorDisputeToYsws: () => Promise.resolve(),
	}))
	void mock.module("@/lib/hackatime", () => ({
		fetchProjectSeconds: () =>
			Promise.resolve(
				projectsState.hackatimeNotFound
					? { error: null, notFound: true, seconds: 0, stale: false }
					: { error: null, notFound: false, seconds: 3600, stale: false },
			),
		listUserProjects: () => Promise.resolve([{ name: "proj-a", totalSeconds: 3600 }]),
		phaseWeekWindow: () => Promise.resolve(null),
	}))
	void mock.module("@/lib/forge", () => ({
		forgeById: (id: string) => ({ id, label: id === "github" ? "GitHub" : "GitLab" }),
	}))
	void mock.module("@/lib/forge-write", () => ({
		forgeCredentials: () => Promise.resolve(true),
		listWritableRepos: () =>
			Promise.resolve([
				{
					defaultBranch: "main",
					fullName: "x/y",
					name: "y",
					ownerPath: "x",
					private: false,
					pushedAt: null,
					url: "https://github.com/x/y",
				},
			]),
	}))
	void mock.module("@/lib/repo-ref", () => ({
		repoRefFromLink: (repo: string | null) =>
			repo?.includes("github") ? { forge: { id: "github", label: "GitHub" } } : null,
	}))
	void mock.module("@/lib/shop", () => ({
		cancelOrder: (id: string, userId: string, reason: string | null) => {
			shopState.calls.push({ fn: "cancelOrder", id, reason, userId })
			return Promise.resolve(shopState.order)
		},
		changeDeliveryPreference: (id: string, userId: string, deliveryPreference: string) => {
			shopState.calls.push({ deliveryPreference, fn: "changeDeliveryPreference", id, userId })
			return Promise.resolve(shopState.order)
		},
		getShopItemsFor: () =>
			Promise.resolve({
				balances: { banked: 200, spendable: 500, total: 700 },
				country: "GB",
				items: [{ id: "item-1" }],
				regionId: "eu",
				regions: [{ id: "eu", name: "Europe" }],
			}),
		purchase: (
			userId: string,
			shopItemId: string,
			quantity: number,
			deliveryPreference: string,
			idempotencyKey?: string,
			note?: string | null,
		) => {
			shopState.calls.push({ deliveryPreference, fn: "purchase", idempotencyKey, note, quantity, shopItemId, userId })
			return shopState.failCode
				? Promise.reject(new HttpError(shopState.failCode, "Purchase refused"))
				: Promise.resolve(shopState.order)
		},
		shopOrderPublicFields: ["id"],
		toShopOrderPublic: (row: unknown) => row,
	}))
}
