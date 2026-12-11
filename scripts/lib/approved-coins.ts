import { type LedgerKind, ReviewResult } from "../../src/lib/enums"
import db from "../../src/lib/prisma8"

/**
 * The money maths the three approved-coins scripts (audit, declined-funding backfill, zero-hours backfill) must agree on: what the ledger holds for a project, which approval still stands, and what funded block a frozen decision carried.
 *
 * These scripts run against production money, so "expected coins" having three spellings was three chances to bake in a different answer. One module, read by all three.
 */

/** One project's ledger total across the given kinds: what was actually paid there. */
export async function ledgerTotal(themeProjectId: string, userId: string, kinds: LedgerKind[]): Promise<number> {
	const { total } = await db.orm.public.LedgerEntry.where({ themeProjectId, userId })
		.where(entry => entry.kind.in(kinds))
		.aggregate(sum => ({ total: sum.sum("amount") }))
	return total ?? 0
}

/**
 * Ledger totals for many projects at once, keyed `${themeProjectId}:${userId}:${kind}`.
 *
 * The audit walks every approved phase; asking per phase is one round trip each. One read of those projects' entries, summed here, answers all of them.
 */
export async function ledgerTotalsByProjectUserKind(
	pairs: readonly { themeProjectId: string; userId: string }[],
): Promise<Map<string, number>> {
	const totals = new Map<string, number>()
	if (pairs.length === 0) return totals
	const wanted = new Set(pairs.map(pair => `${pair.themeProjectId}:${pair.userId}`))
	const projectIds = [...new Set(pairs.map(pair => pair.themeProjectId))]
	const entries = await db.orm.public.LedgerEntry.where(entry => entry.themeProjectId.in(projectIds))
		.select("amount", "kind", "themeProjectId", "userId")
		.all()
	for (const entry of entries) {
		const owner = `${entry.themeProjectId}:${entry.userId}`
		if (!wanted.has(owner)) continue
		const key = `${owner}:${entry.kind}`
		totals.set(key, (totals.get(key) ?? 0) + entry.amount)
	}
	return totals
}

/** The total across `kinds` in a `ledgerTotalsByProjectUserKind` map. */
export function ledgerTotalFrom(
	totals: Map<string, number>,
	themeProjectId: string,
	userId: string,
	kinds: readonly LedgerKind[],
): number {
	return kinds.reduce((sum, kind) => sum + (totals.get(`${themeProjectId}:${userId}:${kind}`) ?? 0), 0)
}

/** The newest standing approval among a submission's reviews: the decision still paying. */
export function latestLiveApproval<R extends { createdAt: string; invalidated: boolean; result: ReviewResult }>(
	reviews: readonly R[],
): R | undefined {
	return reviews
		.filter(review => !review.invalidated && review.result === ReviewResult.APPROVED)
		.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
		.at(-1)
}

/**
 * The funded block a frozen decision carried: the recorded figure when there is one, else the tier's block when the decision actually bought a grant, else none.
 */
export function fundedHoursForFrozen(
	frozenFundingHours: number | null,
	grantUsd: number,
	tierFundingHours: number,
): number {
	return frozenFundingHours ?? (grantUsd > 0 ? tierFundingHours : 0)
}
