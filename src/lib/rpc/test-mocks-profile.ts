import { mock } from "bun:test"
import { projectsState } from "./test-mocks-projects"

/**
 * The profile/onboarding-slice mocks: currency, printer, identity/address reminders, NPS, signups, onboarding, analytics and repo-sync plumbing.
 *
 * Split from `test-mocks` to keep both files reviewable. Factories read state at call time, so the imports here are safe.
 */

export const profileState = {
	addressNeeded: false,
	identityNeeded: true,
	noEmail: false,
	npsSkipped: false,
	npsState: { score: 7, textsDone: false } as { [_: string]: unknown },
	npsWrites: [] as { [_: string]: unknown }[],
	onboardingRaw: { reached: 2 } as { [_: string]: unknown },
	/** The files the maker has yet to agree to replace. */
	repoReplaces: [] as string[],
	repoSyncCalls: [] as string[],
	resetCalls: [] as string[],
	signupResult: { ok: true, referralCode: "ABC123" } as { [_: string]: unknown },
	submitCalls: [] as { [_: string]: unknown }[],
	submitResult: {
		completed: false,
		repoRequest: null,
		state: { project: { id: "project-1" }, reached: 3 },
		touchedProject: false,
	} as { [_: string]: unknown },
	weekBlocked: false,
}

/** Register the profile/onboarding mocks. Called by `installRpcMocks`. */
export function installProfileMocks(): void {
	void mock.module("@/lib/currency", () => ({
		appendLedgerEntry: (tx: unknown, entry: { [_: string]: unknown }) => {
			profileState.npsWrites.push({ ledger: entry, tx: typeof tx })
			return Promise.resolve({ balanceAfter: 600, balanceBefore: 500 })
		},
		CoinBucket: { BANKED: "BANKED", SPENDABLE: "SPENDABLE" },
		getBalances: () => Promise.resolve({ banked: 200, bankedCoins: 200, coins: 500, spendable: 500, total: 700 }),
		getEarnedCredit: () => Promise.resolve(42),
		LedgerKind: { ADMIN_ADJUSTMENT: "ADMIN_ADJUSTMENT" },
		lockUserCredit: () => Promise.resolve(),
	}))
	void mock.module("@/lib/printer", () => ({
		getPrinterQualification: () => Promise.resolve({ qualified: true }),
		updatePrinterAwardStatus: (id: string, data: unknown) => {
			profileState.npsWrites.push({ award: id, data })
			return Promise.resolve({ id, status: "SHIPPED" })
		},
	}))
	void mock.module("@/lib/avatar", () => ({
		avatarUrl: () => "https://avatar.test/me.png",
	}))
	void mock.module("@/lib/identity-reminder-needed", () => ({
		identityNeeded: () => Promise.resolve(profileState.identityNeeded),
		identityReminderNeeded: () => Promise.resolve(profileState.identityNeeded),
	}))
	void mock.module("@/lib/shipping-address", () => ({
		addressReminderNeeded: () => Promise.resolve(profileState.addressNeeded),
		handInAddressMissing: () => Promise.resolve(false),
	}))
	void mock.module("@/lib/airtable/nps", () => ({
		readNpsState: () => Promise.resolve(profileState.npsState),
		writeNpsScore: (userId: string, score: number) => {
			profileState.npsWrites.push({ score, userId })
			return Promise.resolve(profileState.npsSkipped ? { skipped: "unconfigured" } : {})
		},
		writeNpsTexts: (userId: string, data: unknown) => {
			profileState.npsWrites.push({ data, userId })
			return Promise.resolve(profileState.npsSkipped ? { skipped: "unconfigured" } : {})
		},
	}))
	void mock.module("@/lib/site/signups", () => ({
		normalizeEmail: (email: string) => (profileState.noEmail ? null : email.trim().toLowerCase()),
		recordSignup: () => Promise.resolve(profileState.signupResult),
	}))
	void mock.module("@/lib/onboarding", () => ({
		getOnboardingState: () => Promise.resolve(profileState.onboardingRaw),
		resetOnboarding: (userId: string) => {
			profileState.resetCalls.push(userId)
			return Promise.resolve()
		},
		submitStep: (userId: string, step: unknown) => {
			profileState.submitCalls.push({ step, userId })
			return Promise.resolve(profileState.submitResult)
		},
	}))
	void mock.module("@/lib/onboarding-view", () => ({
		toOnboardingView: (state: { reached: number }) => ({ marker: "view", reached: state.reached }),
	}))
	void mock.module("@/lib/analytics", () => ({
		markProjectCreated: () => Promise.resolve(),
		markSubmission: () => Promise.resolve(),
		recomputeActiveDays: () => Promise.resolve(),
		recomputeWeek: () => Promise.resolve(),
	}))
	void mock.module("@/lib/repo-sync", () => ({
		disableRepoSync: (id: string) => {
			projectsState.notifyCalls.push(`disable:${id}`)
			return Promise.resolve()
		},
		enableRepoSync: (projectId: string, _userId: string, repo: string, mayReplace: boolean) => {
			profileState.repoSyncCalls.push(projectId)
			const replaces = mayReplace ? [] : profileState.repoReplaces
			return Promise.resolve({ files: replaces.length > 0 ? [] : [{ bytes: 1, path: "JOURNAL.md" }], replaces, repo })
		},
		getRepoSyncState: () => Promise.resolve(projectsState.repoSyncFull),
		runProjectSync: () => Promise.resolve([{ path: "JOURNAL.md" }]),
		scheduleRepoSync: (id: string) => {
			projectsState.repoSyncCalls.push(id)
			return Promise.resolve()
		},
	}))
}
