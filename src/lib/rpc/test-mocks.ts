import { mock } from "bun:test"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { fail } from "@/lib/api"
import { type ApiErrorCode, HttpError } from "@/lib/errors"
import type { Guard } from "@/lib/guards"
import { Role } from "@/lib/permissions"
import { installAdminMocks } from "./test-mocks-admin"
import { feedState, installFeedMocks } from "./test-mocks-feed"
import { installProfileMocks, profileState } from "./test-mocks-profile"
import { installProjectsMocks, projectsState } from "./test-mocks-projects"

export { feedState, reelState } from "./test-mocks-feed"
export { profileState } from "./test-mocks-profile"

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

export const auditState = { entries: [] as { action: string; metadata?: unknown }[] }

export const dbState = {
	adminCount: 2,
	bomAggregate: { count: 0, sortOrder: null } as { [_: string]: unknown },
	bomCurrent: [] as { [_: string]: unknown }[],
	bomItemRow: null as { [_: string]: unknown } | null,
	bomItems: [] as { [_: string]: unknown }[],
	bomLatest: null as { [_: string]: unknown } | null,
	createdLinks: [] as { [_: string]: unknown }[],
	createdMessages: [] as { [_: string]: unknown }[],
	createdNotes: [] as { [_: string]: unknown }[],
	createdSessionFull: null as { [_: string]: unknown } | null,
	createdSessions: [] as { [_: string]: unknown }[],
	dispute: null as { [_: string]: unknown } | null,
	emailTaken: null as { [_: string]: unknown } | null,
	eventRow: null as { [_: string]: unknown } | null,
	hackatimeClash: null as { [_: string]: unknown } | null,
	hackatimeFirst: null as { [_: string]: unknown } | null,
	hackatimeLinkRow: null as { [_: string]: unknown } | null,
	hackatimeOther: null as { [_: string]: unknown } | null,
	ledgerRows: [] as { [_: string]: unknown }[],
	meUser: null as { [_: string]: unknown } | null,
	noteRow: null as { [_: string]: unknown } | null,
	post: null as { checkpointKey: string | null; id: string; themeProjectId: string | null } | null,
	project: null as { [_: string]: unknown } | null,
	projectFull: null as { [_: string]: unknown } | null,
	projectSubmissions: [] as { [_: string]: unknown }[],
	purchaseRows: [] as { [_: string]: unknown }[],
	reels: [] as { [_: string]: unknown }[],
	regionPriceRow: null as { [_: string]: unknown } | null,
	regionRow: null as { [_: string]: unknown } | null,
	reportRow: null as { [_: string]: unknown } | null,
	reportTargetRow: null as { [_: string]: unknown } | null,
	review: null as { [_: string]: unknown } | null,
	roleRow: null as { [_: string]: unknown } | null,
	sessionRow: null as { [_: string]: unknown } | null,
	sessionTimelapseRows: [] as { [_: string]: unknown }[],
	settingsRow: null as { [_: string]: unknown } | null,
	shopItemRow: null as { [_: string]: unknown } | null,
	shopOrders: [] as { [_: string]: unknown }[],
	shopRegion: null as { [_: string]: unknown } | null,
	staffOrder: null as { [_: string]: unknown } | null,
	staffOrderFull: null as { [_: string]: unknown } | null,
	standingFlag: null as { [_: string]: unknown } | null,
	submission: null as { [_: string]: unknown } | null,
	themeProjectRow: null as { [_: string]: unknown } | null,
	upcomingEvents: [] as { [_: string]: unknown }[],
	updateCount: 1,
	updatedNotes: [] as { [_: string]: unknown }[],
	updatedSession: null as { [_: string]: unknown } | null,
	userUpdates: [] as { [_: string]: unknown }[],
	vendorRows: [] as { [_: string]: unknown }[],
	weekExtension: null as { [_: string]: unknown } | null,
}

/** One reusable stand-in for the query-builder chains the review handlers drive: every narrowing step returns the same chain, `first`/`all` settle from state. */
interface FakeChain {
	aggregate(): Promise<unknown>
	all(): Promise<unknown>
	cursor(): FakeChain
	delete(): Promise<unknown>
	deleteAndCount(): Promise<unknown>
	distinct(): FakeChain
	first(): Promise<unknown>
	firstOrThrow(): Promise<unknown>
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
		deleteAndCount: () => Promise.resolve(dbState.updateCount),
		distinct: () => chain,
		first: () => Promise.resolve(first()),
		firstOrThrow: () => Promise.resolve(first()),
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

export const disputesState = { calls: [] as { action: string; id: string; isAdmin: boolean; outcome?: string }[] }

export const telescreenState = { calls: [] as string[], configured: true }

export const afterState = { count: 0 }

export const programState = {
	accessOpen: true,
	editLock: null as string | null,
	weekOpen: true,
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

/** The stub error the airtable client mock rejects with, named so instanceof checks in the libraries read it as the real refusal. */
function AirtableError(this: Error, message?: string): void {
	this.name = "AirtableError"
	this.message = message ?? ""
}

function installCoreMocks(): void {
	installApiAuditMocks()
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
	void mock.module("@/lib/prisma8", () => {
		const models = {
			BomItem: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdSessions.push({ bom: row })
					return Promise.resolve({ id: "bom-1" })
				},
				createAll: (rows: { [_: string]: unknown }[]) => {
					dbState.createdSessions.push(...rows)
					return Promise.resolve()
				},
				where: () => ({
					...fakeChain(
						() => dbState.bomItemRow,
						() => [],
					),
					aggregate: () => Promise.resolve(dbState.bomAggregate),
				}),
			},
			ContentReport: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdSessions.push({ report: row })
					return Promise.resolve({ id: "report-1" })
				},
				where: () => fakeChain(() => dbState.reportRow),
				whereUnique: () => fakeChain(() => dbState.reportRow),
			},
			HackatimeLink: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdSessions.push({ hackatimeLink: row })
					return Promise.resolve({ id: "link-1", ...row })
				},
				where: (arg?: { [_: string]: unknown }) => {
					// The link handlers query by id (unlink), by project and phase (the same-phase duplicate and the other-phase link), or by project name alone (another of the maker's projects). Answer the row that query would see, so a phase filter filters here too.
					const row = (): unknown => {
						if (arg?.id) return dbState.hackatimeLinkRow
						if (arg?.phase) return dbState.hackatimeFirst?.phase === arg.phase ? dbState.hackatimeFirst : null
						if (arg?.themeProjectId) return dbState.hackatimeFirst
						return dbState.hackatimeOther ?? dbState.hackatimeClash
					}
					const chain = fakeChain(row, () => [])
					return { ...chain, include: () => chain }
				},
			},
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
				whereUnique: () => fakeChain(() => dbState.reportTargetRow),
			},
			PostComment: {
				whereUnique: () => fakeChain(() => dbState.reportTargetRow),
			},
			ProgramEvent: {
				create: (row: { [_: string]: unknown }) => Promise.resolve({ id: "event-1", ...row }),
				where: () =>
					fakeChain(
						() => null,
						() => dbState.upcomingEvents,
					),
				whereUnique: () => fakeChain(() => dbState.eventRow),
			},
			ProgramSettings: {
				where: () => ({
					update: (row: { [_: string]: unknown }) => {
						dbState.userUpdates.push({ settings: row })
						return Promise.resolve(dbState.settingsRow)
					},
				}),
			},
			PublicReel: {
				createAll: (rows: { [_: string]: unknown }[]) => {
					dbState.createdLinks.push(...rows)
					return Promise.resolve()
				},
				where: () => ({
					deleteAndCount: () => Promise.resolve(dbState.updateCount),
					select: () => ({ all: () => Promise.resolve([]) }),
				}),
			},
			ReviewDispute: {
				create: (row: { [_: string]: unknown }) => {
					if (projectsState.disputeDuplicate)
						return Promise.reject(Object.assign(new Error("unique violation"), { code: "23505" }))
					dbState.createdSessions.push({ dispute: row })
					return Promise.resolve({ id: "dispute-1" })
				},
				where: () => fakeChain(() => dbState.dispute),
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
			ShopItem: {
				create: (row: { [_: string]: unknown }) => {
					dbState.shopItemRow = { grantCardMerchantIds: [], ...row, id: typeof row.id === "string" ? row.id : "item-1" }
					return Promise.resolve(dbState.shopItemRow)
				},
				where: () => {
					const chain = fakeChain(() => dbState.shopItemRow)
					return { ...chain, update: () => Promise.resolve(dbState.shopItemRow) }
				},
				whereUnique: () => fakeChain(() => dbState.shopItemRow),
			},
			ShopItemRegionPrice: {
				create: (row: { [_: string]: unknown }) => Promise.resolve(row),
				where: () => fakeChain(() => dbState.regionPriceRow),
			},
			ShopOrder: {
				where: () =>
					fakeChain(
						() => null,
						() => dbState.shopOrders,
					),
				whereUnique: () => fakeChain(() => dbState.staffOrder),
			},
			ShopRegion: {
				create: (row: { [_: string]: unknown }) => {
					dbState.regionRow = { active: true, ...row }
					return Promise.resolve(dbState.regionRow)
				},
				where: () => {
					const chain = fakeChain(() => dbState.regionRow ?? dbState.shopRegion)
					return { ...chain, update: () => Promise.resolve(dbState.regionRow ?? dbState.shopRegion) }
				},
				whereUnique: () => fakeChain(() => dbState.regionRow ?? dbState.shopRegion),
			},
			ShopVendor: {
				where: () =>
					fakeChain(
						() => null,
						() => dbState.vendorRows,
					),
			},
			SubmissionReview: {
				where: () => fakeChain(() => dbState.review),
			},
			ThemeProject: {
				where: () => {
					const chain = fakeChain(
						() => dbState.themeProjectRow ?? dbState.projectFull ?? dbState.project,
						() => [],
					)
					const withUpdate = {
						...chain,
						select: () => withUpdate,
						update: () => Promise.resolve(dbState.projectFull),
					}
					return { ...chain, select: () => withUpdate, update: () => Promise.resolve(dbState.projectFull) }
				},
				whereUnique: () => fakeChain(() => dbState.projectFull ?? dbState.project),
			},
			User: {
				where: () => {
					const chain = {
						select: () => chain,
						update: (row: { [_: string]: unknown }) => {
							dbState.userUpdates.push(row)
							return Promise.resolve(dbState.meUser)
						},
						where: () => ({ select: () => ({ first: () => Promise.resolve(dbState.emailTaken) }) }),
					}
					return chain
				},
				whereUnique: () => {
					const chain = fakeChain(() => dbState.meUser)
					return { ...chain, include: () => chain }
				},
			},
			UserRole: {
				create: (row: { [_: string]: unknown }) => {
					dbState.createdSessions.push({ role: row })
					return Promise.resolve({ id: "role-1" })
				},
				where: () => ({
					...fakeChain(
						() => dbState.roleRow,
						() => [],
					),
					aggregate: () => Promise.resolve({ count: dbState.adminCount }),
				}),
			},
			WeekExtension: {
				upsert: (args: { [_: string]: unknown }) => {
					dbState.userUpdates.push({ weekUpsert: args })
					return Promise.resolve({})
				},
				where: () => fakeChain(() => dbState.weekExtension),
				whereUnique: () => fakeChain(() => dbState.weekExtension),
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
		return {
			default: fakeDb,
			isUniqueViolation: (err: unknown) =>
				typeof err === "object" && err !== null && "code" in err && err.code === "23505",
		}
	})
}

function installApiAuditMocks(): void {
	void mock.module("@/lib/api", () => ({
		rateLimitedInMemory: () => feedState.rateLimited,
	}))
	void mock.module("@/lib/audit", () => ({
		AuditAction: {
			ADMIN_ADJUST_CREDIT: "ADMIN_ADJUST_CREDIT",
			ADMIN_CHANGE_EMAIL: "ADMIN_CHANGE_EMAIL",
			ADMIN_CREATE_PROGRAM_EVENT: "ADMIN_CREATE_PROGRAM_EVENT",
			ADMIN_CREATE_SHOP_ITEM: "ADMIN_CREATE_SHOP_ITEM",
			ADMIN_CREATE_SHOP_REGION: "ADMIN_CREATE_SHOP_REGION",
			ADMIN_DELETE_PROGRAM_EVENT: "ADMIN_DELETE_PROGRAM_EVENT",
			ADMIN_DISMISS_REPORT: "ADMIN_DISMISS_REPORT",
			ADMIN_FLAG_FRAUD: "ADMIN_FLAG_FRAUD",
			ADMIN_FORCE_SUBMIT_PHASE: "ADMIN_FORCE_SUBMIT_PHASE",
			ADMIN_FULFILL_ORDER: "ADMIN_FULFILL_ORDER",
			ADMIN_GRANT_EXTENSION: "ADMIN_GRANT_EXTENSION",
			ADMIN_GRANT_ROLE: "ADMIN_GRANT_ROLE",
			ADMIN_HIDE_COMMENT: "ADMIN_HIDE_COMMENT",
			ADMIN_HIDE_POST: "ADMIN_HIDE_POST",
			ADMIN_REJECT_ORDER: "ADMIN_REJECT_ORDER",
			ADMIN_RESET_ONBOARDING: "ADMIN_RESET_ONBOARDING",
			ADMIN_RESOLVE_REPORT: "ADMIN_RESOLVE_REPORT",
			ADMIN_RESTORE_COMMENT: "ADMIN_RESTORE_COMMENT",
			ADMIN_RESTORE_POST: "ADMIN_RESTORE_POST",
			ADMIN_RETIRE_SHOP_ITEM: "ADMIN_RETIRE_SHOP_ITEM",
			ADMIN_REVOKE_ROLE: "ADMIN_REVOKE_ROLE",
			ADMIN_SET_REGION_PRICE: "ADMIN_SET_REGION_PRICE",
			ADMIN_SYNC_BOM: "ADMIN_SYNC_BOM",
			ADMIN_UNDO_BOM_SYNC: "ADMIN_UNDO_BOM_SYNC",
			ADMIN_UNFLAG_FRAUD: "ADMIN_UNFLAG_FRAUD",
			ADMIN_UNSUBMIT_PHASE: "ADMIN_UNSUBMIT_PHASE",
			ADMIN_UPDATE_ORDER_FULFILLMENT: "ADMIN_UPDATE_ORDER_FULFILLMENT",
			ADMIN_UPDATE_PROGRAM_EVENT: "ADMIN_UPDATE_PROGRAM_EVENT",
			ADMIN_UPDATE_PROGRAM_SETTINGS: "ADMIN_UPDATE_PROGRAM_SETTINGS",
			ADMIN_UPDATE_SHOP_ITEM: "ADMIN_UPDATE_SHOP_ITEM",
			ADMIN_UPDATE_SHOP_REGION: "ADMIN_UPDATE_SHOP_REGION",
			REVIEW_APPROVE_HOURS: "REVIEW_APPROVE_HOURS",
			REVIEW_CLAIM: "REVIEW_CLAIM",
			REVIEW_RELEASE: "REVIEW_RELEASE",
			SYSTEM_AUTO_HIDE_COMMENT: "SYSTEM_AUTO_HIDE_COMMENT",
			SYSTEM_AUTO_HIDE_POST: "SYSTEM_AUTO_HIDE_POST",
			USER_ADVANCE_ONBOARDING: "USER_ADVANCE_ONBOARDING",
			USER_CANCEL_ORDER: "USER_CANCEL_ORDER",
			USER_COMMENT_POST: "USER_COMMENT_POST",
			USER_COMPLETE_ONBOARDING: "USER_COMPLETE_ONBOARDING",
			USER_CREATE_POST: "USER_CREATE_POST",
			USER_CREATE_POST_FAILED: "USER_CREATE_POST_FAILED",
			USER_CREATE_REPORT: "USER_CREATE_REPORT",
			USER_CREATE_SESSION: "USER_CREATE_SESSION",
			USER_DELETE_COMMENT: "USER_DELETE_COMMENT",
			USER_DELETE_POST: "USER_DELETE_POST",
			USER_DELETE_PROJECT: "USER_DELETE_PROJECT",
			USER_DELETE_SESSION: "USER_DELETE_SESSION",
			USER_DISPUTE_REVIEW: "USER_DISPUTE_REVIEW",
			USER_LINK_HACKATIME: "USER_LINK_HACKATIME",
			USER_PLACE_ORDER: "USER_PLACE_ORDER",
			USER_SET_PARTICIPANT_GOAL: "USER_SET_PARTICIPANT_GOAL",
			USER_SET_PRINTER_GOAL: "USER_SET_PRINTER_GOAL",
			USER_SUBMIT_PHASE: "USER_SUBMIT_PHASE",
			USER_UNLINK_HACKATIME: "USER_UNLINK_HACKATIME",
			USER_UNSUBMIT_PHASE: "USER_UNSUBMIT_PHASE",
			USER_UPDATE_PROJECT: "USER_UPDATE_PROJECT",
			USER_UPDATE_REPO_SYNC: "USER_UPDATE_REPO_SYNC",
			USER_UPDATE_SESSION: "USER_UPDATE_SESSION",
		},
		logAudit: (entry: { action: string; metadata?: unknown }) => {
			auditState.entries.push(entry)
			return Promise.resolve()
		},
		logAuditTx: (_tx: unknown, entry: { action: string; metadata?: unknown }) => {
			auditState.entries.push(entry)
			return Promise.resolve()
		},
		requestInfo: () => Promise.resolve({ ip: null, userAgent: null }),
	}))
}

function installReviewMocks(): void {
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
		startOfDay: (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()),
		WEEK_CLOSED_MESSAGE: "That week is closed",
		weekCloseFor: () => new Date(Date.now() + 86_400_000),
		workedDayFor: () => "2026-01-01",
	}))
	void mock.module("@/lib/airtable/client", () => {
		const record = z.object({
			createdTime: z.string().optional(),
			fields: z.record(z.string(), z.unknown()),
			id: z.string(),
		})
		const list = z.object({ offset: z.string().optional(), records: z.array(record) })
		return {
			AirtableCreatedSchema: z.object({ id: z.string() }),
			AirtableDeletedRecordsSchema: z.object({ records: z.array(z.object({ id: z.string() })) }),
			AirtableDeletedSchema: z.object({ deleted: z.boolean() }),
			AirtableError,
			AirtableListSchema: list,
			AirtableRecordSchema: record,
			AirtableUpsertSchema: list.extend({ updatedRecords: z.array(z.string()).optional() }),
			airtableFetch: () => Promise.reject(new Error("airtable is mocked in rpc tests")),
			chunk: <T>(items: readonly T[], size = 10): T[][] => {
				const out: T[][] = []
				for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
				return out
			},
			escapeAirtableValue: (value: string) => value,
			getAirtableConfig: () => null,
			withRateLimitRetry: (_operation: string, fn: () => Promise<unknown>) => fn(),
		}
	})
	void mock.module("@/lib/airtable/sync-labels", () => ({
		reviewOverrideValues: () => Promise.resolve(undefined),
		reviewStatusFor: () => "Pending Review",
		reviewStatusForResult: () => "Pending Review",
	}))
	void mock.module("@/lib/notifications", () => ({
		notifyDisputeReply: () => Promise.resolve(),
		notifyReviewOutcome: () => Promise.resolve(),
		notifyStaffDispute: () => {
			projectsState.notifyCalls.push("staff")
			return Promise.resolve()
		},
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
		closeDispute: (
			id: string,
			_reviewerId: unknown,
			_reviewerEmail: unknown,
			isAdmin?: boolean,
			outcome?: string,
		) => {
			disputesState.calls.push({ action: "close", id, isAdmin: isAdmin ?? false, outcome: outcome ?? "stood" })
			return Promise.resolve()
		},
		sendDisputedPhaseBack: (id: string, _reviewerId: unknown, _reviewerEmail: unknown, isAdmin?: boolean) => {
			disputesState.calls.push({ action: "sendBack", id, isAdmin: isAdmin ?? false })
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
}

export function installRpcMocks(): void {
	// Referral and handoff links are built from the configured origin, which a bare checkout (CI) has not set.
	process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000"
	installCoreMocks()
	installReviewMocks()
	installFeedMocks()
	installProfileMocks()
	installProjectsMocks()
	installAdminMocks()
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
