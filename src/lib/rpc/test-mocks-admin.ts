import { mock } from "bun:test"
import { HttpError } from "@/lib/errors"
import { parseCalendarDay } from "@/lib/time"
import { dbState } from "./test-mocks-state"

/**
 * The admin-slice mocks: directory/ledger/project/fulfilment queries, moderation, penalties, the Macondo import, BOM sync, and legacy DMs.
 *
 * Split from `test-mocks` to keep both files reviewable. Factories read state at call time; `installAdminMocks` is called by `installRpcMocks` before any test file dynamically imports the router.
 */

export const adminState = {
	airtableSkipped: false,
	bomBlock: null as string | null,
	csvCalls: [] as { [_: string]: unknown }[],
	csvProblems: false,
	identityVerified: true,
	moderationCalls: [] as { [_: string]: unknown }[],
	starterProblem: null as string | null,
}

/** Register the admin-slice mocks. Called by `installRpcMocks`. */
export function installAdminMocks(): void {
	void mock.module("@/lib/queries/admin-users", () => ({
		listUsers: (input: { [_: string]: unknown }) => {
			adminState.moderationCalls.push({ fn: "listUsers", input })
			return Promise.resolve({
				items: [{ email: "viewer@example.test", id: "user-1", name: "Viewer", slackId: "U1" }],
				nextCursor: null,
			})
		},
		USER_STATES: ["all", "flagged", "banned", "suspended", "unverified"],
	}))
	void mock.module("@/lib/directory-rows", () => ({
		toDirectoryRows: (items: unknown) => Promise.resolve(items),
	}))
	void mock.module("@/lib/queries/admin-ledger", () => ({
		listLedgerEntries: () => Promise.resolve({ items: dbState.ledgerRows, nextCursor: null }),
	}))
	void mock.module("@/lib/queries/admin-projects", () => ({
		listProjects: () => Promise.resolve({ items: [{ id: "project-1" }], nextCursor: null }),
	}))
	void mock.module("@/lib/project-directory", () => ({
		projectAccessFor: () => ({ includePii: true }),
		projectFiltersFrom: (search: unknown) => search,
		toProjectRow: (project: { id: string }) => ({ id: project.id }),
	}))
	void mock.module("@/lib/queries/fulfillment", () => ({
		FULFILLMENT_ORDER_STATUSES: ["PENDING", "ON_HOLD", "FULFILLED", "CANCELLED"],
		fulfillmentStageOf: (order: { fulfillmentStage?: string }) => order.fulfillmentStage ?? "UNFULFILLED",
		listFulfillmentOrders: () =>
			Promise.resolve({
				items: [{ id: "order-1", placedAt: new Date("2026-01-01T00:00:00.000Z") }],
				nextCursor: null,
			}),
	}))
	void mock.module("@/lib/fulfillment-sheet", () => ({
		fulfillmentFiltersFrom: (search: unknown) => search,
		toFulfillmentJson: (order: { placedAt?: Date }) => ({
			...order,
			placedAt: order.placedAt?.toISOString() ?? order.placedAt,
		}),
	}))
	void mock.module("@/lib/ledger-filters", () => ({
		ledgerKindFrom: (kind: string | undefined) => kind,
		utcDay: (value: string | undefined) => (value === undefined ? undefined : (parseCalendarDay(value) ?? undefined)),
	}))
	void mock.module("@/lib/moderation", () => ({
		banUser: (args: { [_: string]: unknown }) => {
			adminState.moderationCalls.push({ fn: "banUser", ...args })
			return Promise.resolve()
		},
		penaltyFor: (bannedAt: unknown, suspendedUntil: unknown) =>
			bannedAt ? "banned" : suspendedUntil ? "suspended" : "none",
		suspendUser: (args: { [_: string]: unknown }) => {
			adminState.moderationCalls.push({ fn: "suspendUser", ...args })
			return Promise.resolve()
		},
		unbanUser: (args: { [_: string]: unknown }) => {
			adminState.moderationCalls.push({ fn: "unbanUser", ...args })
			return Promise.resolve()
		},
		unsuspendUser: (args: { [_: string]: unknown }) => {
			adminState.moderationCalls.push({ fn: "unsuspendUser", ...args })
			return Promise.resolve()
		},
	}))
	void mock.module("@/lib/hca-profile", () => ({
		isIdentityVerified: () => Promise.resolve(adminState.identityVerified),
		syncHcaProfile: () => Promise.resolve(undefined),
	}))
	void mock.module("@/lib/macondo-projects-csv", () => ({
		importMacondoProjects: (admin: unknown, csv: string) => {
			adminState.csvCalls.push({ admin, csv: csv.slice(0, 20) })
			return adminState.csvProblems
				? Promise.reject(
						new HttpError("VALIDATION_FAILED", "Some rows could not be imported", {
							problems: [{ line: 2, message: "bad row" }],
						}),
					)
				: Promise.resolve({
						alreadyImported: 0,
						failed: 0,
						imported: 1,
						outcomes: [{ email: "a@b.test", projectId: "p1", reason: null, status: "imported", title: "T" }],
						read: 1,
					})
		},
	}))
	void mock.module("@/lib/bom-sync", () => ({
		currentBomLines: () => Promise.resolve(dbState.bomCurrent),
		latestBomEvent: () => Promise.resolve(dbState.bomLatest),
		readSyncMetadata: (metadata: unknown) => metadata,
		recordBomAudit: () => Promise.resolve("audit-2"),
		replaceBomLines: () => Promise.resolve(),
		snapshotFromImport: (line: unknown) => line,
	}))
	void mock.module("@/lib/bom-sync-model", () => ({
		bomUndoBlock: () => adminState.bomBlock,
	}))
	void mock.module("@/lib/legacy-shop-dm", () => ({
		sendLegacyShopDms: (userIds: string[]) =>
			Promise.resolve(userIds.map(userId => ({ reason: null, status: "SENT", userId }))),
		sendLegacyShopTest: () => Promise.resolve({ error: null, status: "SENT" }),
	}))
	void mock.module("@/lib/project-starter", () => ({
		starterProblem: () => adminState.starterProblem,
	}))
}
