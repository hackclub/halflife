import { mock } from "bun:test"
import { HttpError } from "@/lib/errors"
import { dbState, shopState } from "./test-mocks-state"

/**
 * The projects-slice mocks: provisioning, submissions and their propagations, repo sync/checks, and the program gates the project handlers read.
 *
 * Split from `test-mocks` to keep both files reviewable. The state objects it records into (`projectsState` below, plus `dbState`/`shopState` from `test-mocks-state`) are read by the factories at call time, never at module-evaluation time.
 */

/** One fake Lapse clip, for the lapse slice's verification mocks. */
const fakeTimelapse = (id: string) => ({
	createdAt: 1_700_000_000_000,
	durationSeconds: 60,
	hackatimeProject: null,
	id,
	playbackUrl: "https://lapse.test/1",
	thumbnailUrl: null,
	title: "Soldering",
	visibility: "PUBLIC" as const,
})

export const projectsState = {
	airtableSkipped: false,
	analyticsCalls: [] as string[],
	autoHide: false,
	blocked: null as string | null,
	bomLock: null as string | null,
	checkResult: {
		canSubmit: true,
		checkedAt: "2026-01-01T00:00:00.000Z",
		checks: [{ blocking: true, detail: "ok", key: "readme", label: "README", status: "pass" }],
		repo: "https://github.com/x/y",
		unavailable: false,
	} as { [_: string]: unknown },
	confirmedUpload: { contentType: "image/png", folder: "sessions" } as { [_: string]: unknown } | null,
	disputeDuplicate: false,
	ensureCalls: [] as { [_: string]: unknown }[],
	hackatimeNotFound: false,
	hackatimeWindowMissing: false,
	hackatimeWindowsOverlap: false,
	notifyCalls: [] as string[],
	propagateCalls: [] as string[],
	reopenCalls: [] as { [_: string]: string }[],
	reopenedUntil: null as Date | null,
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
	uploadExists: false,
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
		createPendingRow: () => Promise.resolve(null),
		lastRecordId: () => Promise.resolve(undefined),
		recordIdsFromSyncEvents: () => Promise.resolve(undefined),
		removeSubmissionFromYsws: () => Promise.resolve(),
		syncProjectCoverToYsws: () => Promise.resolve(),
		syncSubmissionToYsws: () =>
			Promise.resolve(projectsState.airtableSkipped ? { skipped: "unconfigured" } : { ok: true }),
		withYswsWriteLock: <T>(_id: string, _phase: string, fn: () => Promise<T>) => fn(),
	}))
	void mock.module("@/lib/airtable/loops", () => ({
		syncLoopsWeekSubmitted: () => Promise.resolve(),
	}))
	void mock.module("@/lib/side-effects", () => ({
		trackSideEffect: <T>(_kind: unknown, _meta: unknown, fn: () => Promise<T>) => fn(),
	}))
	void mock.module("@/lib/config/onboarding", () => ({
		starterProjectsFor: () => [{ id: "starter-1" }],
	}))
	void mock.module("@/lib/project-delete", () => ({
		deleteBlockReason: () => Promise.resolve(projectsState.blocked),
	}))
	void mock.module("@/lib/project-reopen", () => ({
		reopenedUntil: () => Promise.resolve(projectsState.reopenedUntil),
		reopenProject: (projectId: string, until: Date) => {
			projectsState.reopenCalls.push({ projectId, until: until.toISOString() })
			return Promise.resolve()
		},
		weeksOfThemes: () => [],
		wipedRejectionWeeks: () => Promise.resolve([]),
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
		requireConfirmedUpload: () => Promise.resolve(projectsState.confirmedUpload ?? {}),
		requireConfirmedUploads: () => Promise.resolve(new Map()),
	}))
	void mock.module("@/lib/uploads/r2", () => ({
		isOwnedKey: () => true,
		objectExists: () => Promise.resolve(projectsState.uploadExists),
		publicUrlFor: (key: string | null | undefined) => (key ? `https://assets.test/${key}` : null),
	}))
	void mock.module("@/lib/lapse", () => ({
		lapseTimelapseUrl: () => Promise.resolve(undefined),
		verifyOwnTimelapses: () => Promise.resolve([]),
		verifyOwnTimelapsesById: () => Promise.resolve(new Map()),
	}))
	void mock.module("@/lib/session-timelapses", () => ({
		reconcileSessionTimelapses: () => Promise.resolve(),
	}))
	void mock.module("@/lib/locks", () => ({
		lockKey: () => Promise.resolve(),
	}))
	void mock.module("@/lib/hours", () => ({
		refreshOverlap: () => Promise.resolve(),
		warmLinkOverlap: () => Promise.resolve(undefined),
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
		listUserProjects: () => Promise.resolve({ projects: [{ name: "proj-a", totalSeconds: 3600 }], unavailable: false }),
		measurePairOverlap: () => Promise.resolve({ buildLinkId: null, intersection: null, seconds: null, unknown: false }),
		phaseWeekWindow: (_theme: string, phase: string) =>
			Promise.resolve(
				projectsState.hackatimeWindowMissing && phase === "DESIGN"
					? null
					: projectsState.hackatimeWindowsOverlap || phase !== "BUILD"
						? { fromSeconds: 0, toSeconds: 100 }
						: { fromSeconds: 200, toSeconds: 300 },
			),
		refreshLinkCache: () => Promise.resolve({ error: null, notFound: false, seconds: 3600, stale: false }),
		windowIntersection: (
			a: { fromSeconds: number; toSeconds: number },
			b: { fromSeconds: number; toSeconds: number },
		) => {
			const fromSeconds = Math.max(a.fromSeconds, b.fromSeconds)
			const toSeconds = Math.min(a.toSeconds, b.toSeconds)
			return fromSeconds <= toSeconds ? { fromSeconds, toSeconds } : null
		},
		windowRemainder: (
			window: { fromSeconds: number; toSeconds: number },
			cut: { fromSeconds: number; toSeconds: number } | null,
		) => {
			if (!cut) return [window]
			const parts: { fromSeconds: number; toSeconds: number }[] = []
			if (window.fromSeconds < cut.fromSeconds)
				parts.push({ fromSeconds: window.fromSeconds, toSeconds: Math.min(window.toSeconds, cut.fromSeconds - 1) })
			if (cut.toSeconds < window.toSeconds)
				parts.push({ fromSeconds: Math.max(window.fromSeconds, cut.toSeconds + 1), toSeconds: window.toSeconds })
			return parts.filter(part => part.fromSeconds <= part.toSeconds)
		},
		windowsOverlap: (
			a: { fromSeconds: number; toSeconds: number },
			b: { fromSeconds: number; toSeconds: number },
		): boolean => a.fromSeconds <= b.toSeconds && b.fromSeconds <= a.toSeconds,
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
		fulfillOrder: (id: string) => {
			projectsState.propagateCalls.push(`fulfill:${id}`)
			return Promise.resolve({ id, status: "FULFILLED", totalCredits: 250 })
		},
		getShopItemsFor: () =>
			Promise.resolve({
				balances: { banked: 200, spendable: 500, total: 700 },
				country: "GB",
				items: [{ id: "item-1" }],
				regionId: "eu",
				regions: [{ id: "eu", name: "Europe" }],
			}),
		getStaffOrder: (_id: string) => Promise.resolve(dbState.staffOrderFull ?? dbState.staffOrder),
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
		rejectOrder: (id: string) => {
			projectsState.propagateCalls.push(`reject:${id}`)
			return Promise.resolve({ id, status: "REJECTED", totalCredits: 250 })
		},
		shopOrderPublicFields: ["id"],
		toShopOrderPublic: (row: unknown) => row,
	}))

	void mock.module("@/lib/grant-card-merchant-admin", () => ({
		createGrantCardMerchant: (input: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push(`merchant:create:${String(input.name)}`)
			return Promise.resolve({ id: "merchant-1", ...input })
		},
		setGrantCardMerchantArchived: (id: string, archived: boolean) => {
			projectsState.propagateCalls.push(`merchant:archive:${id}:${String(archived)}`)
			return Promise.resolve()
		},
		setItemMerchants: () => Promise.resolve(),
		updateGrantCardMerchant: (id: string, fields: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push(`merchant:update:${id}`)
			return Promise.resolve({ id, ...fields })
		},
	}))
	void mock.module("@/lib/shop-vendor-admin", () => ({
		createShopVendor: (input: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push(`vendor:create:${String(input.name)}`)
			return Promise.resolve({ id: "vendor-1", ...input })
		},
		listShopVendors: () => Promise.resolve(dbState.vendorRows),
		setShopVendorArchived: (id: string, archived: boolean) => {
			projectsState.propagateCalls.push(`vendor:archive:${id}:${String(archived)}`)
			return Promise.resolve()
		},
		updateShopVendor: (id: string, fields: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push(`vendor:update:${id}`)
			return Promise.resolve({ id, ...fields })
		},
	}))
	void mock.module("@/lib/shop-purchase-admin", () => ({
		createShopPurchase: (input: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push("purchase:create")
			return Promise.resolve({ id: "purchase-1", ...input })
		},
		getShopPurchase: () => Promise.resolve(dbState.purchaseRows[0] ?? null),
		listPurchasesForOrder: () => Promise.resolve(dbState.purchaseRows),
		updateShopPurchase: (id: string, data: { [_: string]: unknown }) => {
			projectsState.propagateCalls.push(`purchase:update:${id}`)
			return Promise.resolve({ id, ...data })
		},
	}))
	void mock.module("@/lib/shop-grant-cards", () => ({
		cancelShopGrantCard: (id: string) => {
			projectsState.propagateCalls.push(`shopcard:cancel:${id}`)
			return Promise.resolve({ id, status: "CANCELED" })
		},
		issueShopGrantCard: (id: string) => {
			projectsState.propagateCalls.push(`shopcard:issue:${id}`)
			return Promise.resolve({ id: "card-1", shopOrderId: id, status: "ISSUED" })
		},
		reconcileShopGrantCard: (id: string) => {
			projectsState.propagateCalls.push(`shopcard:reconcile:${id}`)
			return Promise.resolve({ id, status: "ISSUED" })
		},
	}))
	void mock.module("@/lib/shop-grant-card-batch", () => ({
		sendShopGrantCardBatch: (input: { orderIds: string[] }) =>
			Promise.resolve(
				input.orderIds.map((orderId, i) => ({
					error: null,
					orderId,
					orderNumber: i + 1,
					sent: true,
				})),
			),
	}))
	void mock.module("@/lib/shop-grant-card-topup", () => ({
		runShopGrantCardTopUps: (args: { dryRun: boolean }) => {
			projectsState.propagateCalls.push(`topup:${String(args.dryRun)}`)
			return Promise.resolve({ dryRun: args.dryRun, outcomes: [] })
		},
		settleStuckTopUp: (id: string, landed: boolean) => {
			projectsState.propagateCalls.push(`topup:settle:${id}:${String(landed)}`)
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/report-takedown", () => ({
		maybeAutoHideReportedContent: () =>
			Promise.resolve({
				hidden: projectsState.autoHide,
				openReportCount: 3,
				threshold: 3,
			}),
	}))
	void mock.module("@/lib/lapse", () => ({
		lapseTimelapseUrl: () => Promise.resolve(undefined),
		listMyTimelapses: () =>
			Promise.resolve({
				nextCursor: null,
				timelapses: [fakeTimelapse("lapse-1")],
			}),
		verifyOwnTimelapses: (_userId: string, ids: readonly string[]) => Promise.resolve(ids.map(id => fakeTimelapse(id))),
		verifyOwnTimelapsesById: (_userId: string, ids: readonly string[]) =>
			Promise.resolve(new Map(ids.map(id => [id, fakeTimelapse(id)] as const))),
	}))
}
