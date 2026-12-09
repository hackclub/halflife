import { mock } from "bun:test"
import { ORPCError } from "@orpc/server"
import { fail } from "@/lib/api"
import { type ApiErrorCode, HttpError } from "@/lib/errors"
import type { Guard } from "@/lib/guards"
import { Role } from "@/lib/permissions"
import { installProjectsMocks, projectsState } from "./test-mocks-projects"

/**
 * Shared in-process mock installer for the RPC procedure tests.
 *
 * Guards and the library functions procedures delegate to are mocked at the module boundary – the same seam
 * `scripts/test-setup.ts` uses for `server-only` – because the real ones resolve a session from `next/headers`
 * and read the database, neither of which exists under `bun test`. Everything between those seams is real: the
 * procedure builders, guard-refusal translation, `HttpError` conversion, input validation, and the HTTP
 * handler's status mapping. Each test file imports `rpc.test`'s siblings through `installRpcMocks()` before
 * dynamically importing the router, and resets/those state objects in its own `beforeEach`.
 */

const fakeUser = { email: "admin@example.com", id: "user-admin", image: null, name: "Admin", timezone: null }

export const guardState = { refuse: false, roles: undefined as Role[] | undefined }
const allowGate = (): Guard => ({ penalty: "none", roles: guardState.roles ?? [Role.ADMIN], user: fakeUser })
const refuseGate = (): Guard => ({ error: fail("UNAUTHENTICATED", "Sign in to continue") })
const resolveMock = () => Promise.resolve(guardState.refuse ? refuseGate() : allowGate())

export const handoffState = {
	claimResult: true,
	status: null as { state: "waiting"; expiresAt: Date } | { state: "expired" } | null,
}

export const grantState = { calls: [] as { admin: { email: string; id: string }; fingerprint?: string }[] }

export const feedState = {
	comment: {
		author: { id: "user-other", image: null, name: "Other" },
		body: "nice build",
		createdAt: new Date("2026-01-01T00:00:00.000Z"),
		id: "comment-1",
		mine: false,
	},
	createdPostInputs: [] as { [_: string]: unknown }[],
	owedError: null as HttpError | null,
	rateLimited: false,
}

const feedPost = {
	author: { id: "user-other", image: null, name: "Other", streak: 3 },
	caption: "hello",
	commentCount: 1,
	durationSeconds: 12,
	height: null,
	id: "post-1",
	kind: "PROGRESS" as const,
	likeCount: 2,
	likedByMe: false,
	pinned: false,
	project: null,
	publishedAt: new Date("2026-01-01T00:00:00.000Z"),
	thumbnailUrl: null,
	videoUrl: "https://example.test/post-1.mp4",
	viewCount: 4,
	width: null,
}

export const auditState = { entries: [] as { action: string; metadata?: unknown }[] }

export const reelState = { lockReason: null as string | null }

export const dbState = {
	createdLinks: [] as { [_: string]: unknown }[],
	createdMessages: [] as { [_: string]: unknown }[],
	createdNotes: [] as { [_: string]: unknown }[],
	createdSessionFull: null as { [_: string]: unknown } | null,
	createdSessions: [] as { [_: string]: unknown }[],
	dispute: null as { [_: string]: unknown } | null,
	meUser: null as { [_: string]: unknown } | null,
	noteRow: null as { [_: string]: unknown } | null,
	post: null as { checkpointKey: string | null; id: string; themeProjectId: string | null } | null,
	project: null as { [_: string]: unknown } | null,
	projectFull: null as { [_: string]: unknown } | null,
	projectSubmissions: [] as { [_: string]: unknown }[],
	reels: [] as { [_: string]: unknown }[],
	review: null as { [_: string]: unknown } | null,
	sessionRow: null as { [_: string]: unknown } | null,
	sessionTimelapseRows: [] as { [_: string]: unknown }[],
	shopOrders: [] as { [_: string]: unknown }[],
	shopRegion: null as { [_: string]: unknown } | null,
	standingFlag: null as { [_: string]: unknown } | null,
	submission: null as { [_: string]: unknown } | null,
	updateCount: 1,
	updatedNotes: [] as { [_: string]: unknown }[],
	updatedSession: null as { [_: string]: unknown } | null,
	userUpdates: [] as { [_: string]: unknown }[],
}

/** One reusable stand-in for the query-builder chains the review handlers drive: every narrowing step returns the same chain, `first`/`all` settle from state. */
interface FakeChain {
	aggregate(): Promise<unknown>
	all(): Promise<unknown>
	cursor(): FakeChain
	delete(): Promise<unknown>
	distinct(): FakeChain
	first(): Promise<unknown>
	include(): FakeChain
	limit(): FakeChain
	orderBy(): FakeChain
	select(): FakeChain
	update(): Promise<unknown>
	updateAll(): Promise<unknown>
	updateAndCount(): Promise<unknown>
	where(): FakeChain
}

export function fakeChain(first: () => unknown, all: () => unknown = () => []): FakeChain {
	const chain: FakeChain = {
		aggregate: () => Promise.resolve({ claimedToday: 0 }),
		all: () => Promise.resolve(all()),
		cursor: () => chain,
		delete: () => Promise.resolve(),
		distinct: () => chain,
		first: () => Promise.resolve(first()),
		include: () => chain,
		limit: () => chain,
		orderBy: () => chain,
		select: () => chain,
		update: () => Promise.resolve(),
		updateAll: () => Promise.resolve(),
		updateAndCount: () => Promise.resolve(dbState.updateCount),
		where: () => chain,
	}
	return chain
}

export const claimState = {
	calls: [] as string[],
	result: { expiresAt: new Date("2026-01-01T00:30:00.000Z"), ok: true } as { [_: string]: unknown },
}

export const finalizeState = {
	calls: [] as { [_: string]: unknown }[],
	deferNext: false,
	outcome: {
		approvedHours: 10,
		coins: null,
		grantUsd: null,
		held: false,
		phase: "DESIGN",
		printerQualified: false,
		result: "APPROVED",
		themeProjectId: "project-1",
		tier: 2,
	} as { [_: string]: unknown },
}

export const adjustState = { calls: [] as { [_: string]: unknown }[] }

export const unifiedState = { calls: [] as { [_: string]: unknown }[] }

export const disputesState = { calls: [] as string[] }

export const telescreenState = { calls: [] as string[], configured: true }

export const afterState = { count: 0 }

export const profileState = {
	addressNeeded: false,
	identityNeeded: true,
	noEmail: false,
	npsSkipped: false,
	npsState: { score: 7, textsDone: false } as { [_: string]: unknown },
	npsWrites: [] as { [_: string]: unknown }[],
	onboardingRaw: { reached: 2 } as { [_: string]: unknown },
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

export const shopState = {
	calls: [] as { [_: string]: unknown }[],
	failCode: null as ApiErrorCode | null,
	order: {
		cancellationReason: null,
		cancelledAt: null,
		deliveryPreference: "SHIP",
		fulfilledAt: null,
		fulfillmentMethod: "NONE",
		fulfillmentStage: "PENDING",
		fulfillmentUpdatedAt: null,
		heldAt: null,
		holdReason: null,
		id: "order-1",
		itemNameSnapshot: "Widget",
		orderNumber: 42,
		placedAt: new Date("2026-01-01T00:00:00.000Z"),
		quantity: 1,
		rejectedAt: null,
		rejectionReason: null,
		shopItemId: "item-1",
		status: "PENDING",
		totalCredits: 250,
		trackingCarrier: null,
		trackingNumber: null,
		unitCredits: 250,
	} as { [_: string]: unknown },
}

export const programState = {
	accessOpen: true,
	editLock: null as string | null,
	weekOpen: true,
}

/** Register every module mock. Call before dynamically importing the router. */
export function installRpcMocks(): void {
	void mock.module("@/lib/guards", () => ({
		isForeignWrite: (req: { method: string; headers: Headers }) => {
			if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return false
			const site = req.headers.get("sec-fetch-site")
			return site !== null && site !== "same-origin"
		},
		requireActiveSession: resolveMock,
		requirePermission: resolveMock,
		requireRole: resolveMock,
		requireSession: resolveMock,
		requireWritePermission: resolveMock,
		requireWriteRole: resolveMock,
	}))
	void mock.module("@/lib/handoff", () => ({
		claimHandoff: () => Promise.resolve(handoffState.claimResult),
		createHandoff: () =>
			Promise.resolve({
				expiresAt: new Date("2026-01-01T00:10:00.000Z"),
				id: "handoff-1",
				token: "secret-token",
			}),
		getHandoffStatus: (id: string) => Promise.resolve(id === "missing" ? null : handoffState.status),
		HANDOFF_TTL_MINUTES: 10,
	}))
	void mock.module("@/lib/grant-card-batch", () => ({
		createGrantCardBatch: (input: { admin: { email: string; id: string }; fingerprint: string }) => {
			grantState.calls.push(input)
			return Promise.resolve({ batchId: "batch-1", totalCents: 1234 })
		},
	}))
	void mock.module("@/lib/grant-card-export", () => ({
		createGrantCardExportBatch: (input: { admin: { email: string; id: string }; fingerprint: string }) => {
			grantState.calls.push(input)
			return Promise.reject(new HttpError("CONFLICT", "No approved project is ready for a card grant"))
		},
	}))
	void mock.module("@/lib/grant-card-process", () => ({
		processCardGrantBatch: () =>
			Promise.resolve({
				batch: { id: "batch-1" },
				outcomes: [],
				remaining: 0,
			}),
	}))
	void mock.module("@/lib/api", () => ({
		rateLimitedInMemory: () => feedState.rateLimited,
	}))
	void mock.module("@/lib/feed", () => ({
		addComment: () => Promise.resolve(feedState.comment),
		createPost: (input: { [_: string]: unknown }) => {
			feedState.createdPostInputs.push(input)
			return Promise.resolve(feedPost)
		},
		deleteOwnPost: () => Promise.resolve(),
		getComments: () => Promise.resolve({ items: [feedState.comment], nextCursor: null }),
		getFeed: () => Promise.resolve({ items: [feedPost], leading: [], nextCursor: null }),
		recordView: () => Promise.resolve(3),
		setLike: () => Promise.resolve({ likeCount: 7, likedByMe: true }),
	}))
	void mock.module("@/lib/audit", () => ({
		AuditAction: {
			ADMIN_RESET_ONBOARDING: "ADMIN_RESET_ONBOARDING",
			REVIEW_APPROVE_HOURS: "REVIEW_APPROVE_HOURS",
			REVIEW_CLAIM: "REVIEW_CLAIM",
			REVIEW_RELEASE: "REVIEW_RELEASE",
			USER_ADVANCE_ONBOARDING: "USER_ADVANCE_ONBOARDING",
			USER_CANCEL_ORDER: "USER_CANCEL_ORDER",
			USER_COMMENT_POST: "USER_COMMENT_POST",
			USER_COMPLETE_ONBOARDING: "USER_COMPLETE_ONBOARDING",
			USER_CREATE_POST: "USER_CREATE_POST",
			USER_CREATE_POST_FAILED: "USER_CREATE_POST_FAILED",
			USER_CREATE_SESSION: "USER_CREATE_SESSION",
			USER_DELETE_POST: "USER_DELETE_POST",
			USER_DELETE_PROJECT: "USER_DELETE_PROJECT",
			USER_DELETE_SESSION: "USER_DELETE_SESSION",
			USER_PLACE_ORDER: "USER_PLACE_ORDER",
			USER_SET_PARTICIPANT_GOAL: "USER_SET_PARTICIPANT_GOAL",
			USER_SET_PRINTER_GOAL: "USER_SET_PRINTER_GOAL",
			USER_SUBMIT_PHASE: "USER_SUBMIT_PHASE",
			USER_UNSUBMIT_PHASE: "USER_UNSUBMIT_PHASE",
			USER_UPDATE_PROJECT: "USER_UPDATE_PROJECT",
			USER_UPDATE_SESSION: "USER_UPDATE_SESSION",
		},
		logAudit: (entry: { action: string; metadata?: unknown }) => {
			auditState.entries.push(entry)
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/reel-gate", () => ({
		assertNoOwedReel: () => (feedState.owedError ? Promise.reject(feedState.owedError) : Promise.resolve()),
		reelLockReason: () => Promise.resolve(reelState.lockReason),
	}))
	void mock.module("@/lib/public-reels", () => ({
		PLATFORM_INFO: {
			INSTAGRAM: { label: "Instagram" },
			TIKTOK: { label: "TikTok" },
			X: { label: "X" },
			YOUTUBE: { label: "YouTube" },
		},
		readPublicReelLink: (platform: string, url: string) =>
			url.includes("bad") ? { error: `That ${platform} link is not valid` } : { url },
	}))
	void mock.module("@/lib/prisma8", () => {
		const models = {
			HcbGrantCard: {
				where: () =>
					fakeChain(
						() => null,
						() => [],
					),
			},
			PhaseSubmission: {
				where: () =>
					fakeChain(
						() => dbState.submission,
						() => dbState.projectSubmissions,
					),
				whereUnique: () => fakeChain(() => dbState.submission),
			},
			Post: {
				where: () => ({
					orderBy: () => ({
						select: () => ({ all: () => Promise.resolve(dbState.reels) }),
					}),
					select: () => ({ first: () => Promise.resolve(dbState.post) }),
				}),
			},
			PublicReel: {
				createAll: (rows: { [_: string]: unknown }[]) => {
					dbState.createdLinks.push(...rows)
					return Promise.resolve()
				},
				where: () => ({ select: () => ({ all: () => Promise.resolve([]) }) }),
			},
			ReviewDispute: {
				whereUnique: () => fakeChain(() => dbState.dispute),
			},
			ReviewDisputeMessage: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdMessages.push(row)
					return Promise.resolve({ body: row.body, id: "message-1" })
				},
			},
			ReviewNote: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdNotes.push(row)
					return Promise.resolve({ id: "note-1" })
				},
				where: () => fakeChain(() => dbState.standingFlag),
				whereUnique: () => fakeChain(() => dbState.noteRow),
			},
			SessionMedia: {
				createAll: (rows: { [_: string]: unknown }[]) => {
					dbState.createdSessions.push(...rows)
					return Promise.resolve()
				},
			},
			SessionTimelapse: {
				createAll: (rows: { [_: string]: unknown }[]) => {
					dbState.createdSessions.push(...rows)
					return Promise.resolve()
				},
				where: () =>
					fakeChain(
						() => null,
						() => dbState.sessionTimelapseRows,
					),
			},
			ShopOrder: {
				where: () =>
					fakeChain(
						() => null,
						() => dbState.shopOrders,
					),
			},
			ShopRegion: {
				whereUnique: () => fakeChain(() => dbState.shopRegion),
			},
			SubmissionReview: {
				where: () => fakeChain(() => dbState.review),
			},
			ThemeProject: {
				where: () =>
					fakeChain(
						() => dbState.projectFull ?? dbState.project,
						() => [],
					),
				whereUnique: () => fakeChain(() => dbState.projectFull ?? dbState.project),
			},
			User: {
				where: () => ({
					update: (row: { [_: string]: unknown }) => {
						dbState.userUpdates.push(row)
						return Promise.resolve()
					},
				}),
				whereUnique: () => fakeChain(() => dbState.meUser),
			},
			WeekExtension: {
				whereUnique: () => fakeChain(() => null),
			},
			WorkSession: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdSessions.push(row)
					return Promise.resolve({ id: "session-1", weekNumber: 1, ...row })
				},
				where: () =>
					fakeChain(
						() => dbState.sessionRow,
						() => [],
					),
				whereUnique: () => {
					const chain = fakeChain(() => dbState.updatedSession)
					const afterInclude = {
						...chain,
						firstOrThrow: () => Promise.resolve(dbState.createdSessionFull),
						include: () => afterInclude,
					}
					return {
						...chain,
						firstOrThrow: () => Promise.resolve(dbState.updatedSession),
						include: () => afterInclude,
					}
				},
			},
		}
		const fakeDb = {
			orm: { public: models },
			transaction: (fn: (tx: { orm: { public: typeof models } }) => unknown) => Promise.resolve(fn(fakeDb)),
		}
		return { default: fakeDb }
	})

	void mock.module("@/lib/review-claims", () => ({
		claimSubmission: (submissionId: string) => {
			claimState.calls.push(submissionId)
			return Promise.resolve(claimState.result)
		},
		releaseClaim: (submissionId: string) => {
			claimState.calls.push(`release:${submissionId}`)
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/review-finalize", () => ({
		finalizeReview: (decision: { [_: string]: unknown }) => {
			finalizeState.calls.push(decision)
			return finalizeState.deferNext
				? Promise.reject(new HttpError("DESIGN_NOT_APPROVED", "Design is not approved"))
				: Promise.resolve(finalizeState.outcome)
		},
	}))
	void mock.module("@/lib/review-deferred", () => ({
		deferBuildApproval: () => Promise.resolve(),
		isDesignNotApproved: (err: unknown) => err instanceof HttpError && err.code === "DESIGN_NOT_APPROVED",
	}))
	void mock.module("@/lib/review-publish", () => ({
		publishHeldApproval: () => Promise.resolve(),
		publishReviewDecision: () => Promise.resolve(),
	}))
	void mock.module("@/lib/review-reversal", () => ({
		reopenPhase: () => Promise.resolve(),
		takeBackDecision: () => Promise.resolve({ phase: "DESIGN", takenBack: "APPROVED" }),
		unapprovePhase: () => Promise.resolve(),
	}))
	void mock.module("@/lib/program", () => ({
		assertDesignOpen: () => Promise.resolve(),
		assertWeekStarted: () =>
			profileState.weekBlocked
				? Promise.reject(new HttpError("WEEK_NOT_STARTED", "Week 1 has not started"))
				: Promise.resolve(),
		changedProjectKeys: (project: { [_: string]: unknown }, data: { [_: string]: unknown }) =>
			Object.entries(data)
				.filter(([, v]) => v !== undefined)
				.map(([k]) => k),
		deadlinePassedFor: () => false,
		FROZEN_PHASE_STATUSES: [],
		getProgramSettings: () => Promise.resolve({ airtableSyncEnabled: false }),
		getShopAccess: () =>
			Promise.resolve({
				closesAt: new Date("2026-03-01T00:00:00.000Z"),
				graceUntil: null,
				open: true,
				reason: "OPEN",
			}),
		getSubmissionAccess: () => Promise.resolve({ open: programState.accessOpen }),
		ignoresSchedule: () => Promise.resolve(false),
		isPhaseDecided: () => false,
		isTimeZone: (zone: string) => zone === "Europe/London" || zone === "UTC",
		isWeekOpen: () => Promise.resolve(programState.weekOpen),
		projectDescriptionLockReason: () => null,
		projectEditLockReason: () => programState.editLock,
		SUBMISSIONS_CLOSED_MESSAGE: "Submissions are closed",
		WEEK_CLOSED_MESSAGE: "That week is closed",
		weekCloseFor: () => new Date(Date.now() + 86_400_000),
		workedDayFor: () => "2026-01-01",
	}))
	void mock.module("@/lib/airtable/client", () => ({
		getAirtableConfig: () => null,
	}))
	void mock.module("@/lib/airtable/review-decision", () => ({
		mirrorReviewDecision: () => Promise.resolve(),
	}))
	void mock.module("@/lib/airtable/sync-labels", () => ({
		reviewStatusFor: () => "Pending Review",
		reviewStatusForResult: () => "Pending Review",
	}))
	void mock.module("@/lib/notifications", () => ({
		notifyDisputeReply: () => Promise.resolve(),
		notifyReviewOutcome: () => Promise.resolve(),
	}))
	void mock.module("@/lib/review-platform/justification", () => ({
		composeJustification: () => "composed",
		signedJustification: (text: string) => text,
	}))
	void mock.module("@/lib/review-platform/queries", () => ({
		getReviewDetail: () => Promise.resolve(null),
	}))
	void mock.module("@/lib/review-platform/viewer", () => ({
		reviewViewerFor: () => ({ displayName: "Admin" }),
	}))
	void mock.module("@/lib/review-hours", () => ({
		adjustApprovedHours: (submissionId: string, reviewer: unknown, entries: unknown, options: unknown) => {
			adjustState.calls.push({ entries, options, reviewer, submissionId })
			return Promise.resolve({
				approvedHours: 5,
				held: true,
				phase: "DESIGN",
				themeProjectId: "project-1",
				unrecovered: 1,
			})
		},
	}))
	void mock.module("@/lib/review-platform/unified", () => ({
		saveUnifiedReview: (id: string, adminId: string, data: unknown) => {
			unifiedState.calls.push({ adminId, data, id })
			return Promise.resolve({ sent: true })
		},
	}))
	void mock.module("@/lib/disputes", () => ({
		closeDispute: (id: string) => {
			disputesState.calls.push(`close:${id}`)
			return Promise.resolve()
		},
		sendDisputedPhaseBack: (id: string) => {
			disputesState.calls.push(`sendBack:${id}`)
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/telescreen", () => ({
		isRobertConfigured: () => telescreenState.configured,
		isSporkConfigured: () => telescreenState.configured,
		recordRobertOutcome: () => Promise.resolve(),
		refreshFromRobert: () => Promise.resolve(),
		SPORK_VERDICTS: ["real", "false_flag"],
		screenWithSpork: () => Promise.resolve(),
		setSporkVerdict: (projectId: string, verdict: unknown) => {
			telescreenState.calls.push(`verdict:${projectId}:${String(verdict)}`)
			return Promise.resolve()
		},
		submitToRobert: (projectId: string) => {
			telescreenState.calls.push(`submit:${projectId}`)
			return Promise.resolve()
		},
		TelescreenError: class extends Error {},
	}))
	void mock.module("next/server", () => ({
		after: () => {
			afterState.count += 1
		},
	}))

	installProfileMocks()
	installProjectsMocks()
}

/** The code a thrown ORPCError carries, so assertions narrow instead of asserting. */
export function orpcCode(err: unknown): string | undefined {
	if (!(err instanceof ORPCError)) return undefined
	const code = String(err.code)
	return code
}

/** What a call threw, or null when it landed – the assertions below read better than nested try/catch. */
export async function capture(call: () => Promise<unknown>): Promise<unknown> {
	try {
		await call()
		return null
	} catch (err) {
		return err
	}
}

function installProfileMocks(): void {
	void mock.module("@/lib/currency", () => ({
		getBalances: () => Promise.resolve({ bankedCoins: 200, coins: 500 }),
		getEarnedCredit: () => Promise.resolve(42),
		lockUserCredit: () => Promise.resolve(),
	}))
	void mock.module("@/lib/printer", () => ({
		getPrinterQualification: () => Promise.resolve({ qualified: true }),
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
		enableRepoSync: (projectId: string) => {
			profileState.repoSyncCalls.push(projectId)
			return Promise.resolve()
		},
		getRepoSyncState: () => Promise.resolve(projectsState.repoSyncState),
		scheduleRepoSync: (id: string) => {
			projectsState.repoSyncCalls.push(id)
			return Promise.resolve()
		},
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
