import "server-only"
import type { LedgerKind } from "@/lib/enums"
import db from "@/lib/prisma8"
import { parseDbTimestamp } from "@/lib/time"

/** One coin movement, as the maker's own history states it: what moved, how much, and on which project. */
export interface CoinHistoryRow {
	amount: number
	createdAt: Date
	id: string
	kind: LedgerKind
	note: string | null
	/** The project the movement belongs to, when it has one. Resolved even for a since-deleted project – the history outlives it. */
	projectTitle: string | null
}

/**
 * A maker's recent coin movements, newest first.
 *
 * The balance alone left every mint and spend unexplained – coins landing at approval, a purchase leaving, returned-card coins arriving up to an hour after the balance changed – so the shop page now lists the last few movements in the words the ledger itself uses (`ledgerKindLabel`). Title lookup is one extra batch query for the projects named, skipped entirely when no row names one. Timestamps are Dates, parsed from the PostgreSQL text Prisma 8 returns.
 */
export async function listOwnCoinHistory(userId: string, limit = 15): Promise<CoinHistoryRow[]> {
	const entries = await db.orm.public.LedgerEntry.where({ userId })
		.orderBy([entry => entry.createdAt.desc(), entry => entry.id.desc()])
		.select("amount", "createdAt", "id", "kind", "note", "themeProjectId")
		.limit(limit)
		.all()

	const projectIds = [...new Set(entries.flatMap(entry => (entry.themeProjectId ? [entry.themeProjectId] : [])))]
	const projects =
		projectIds.length === 0
			? []
			: await db.orm.public.ThemeProject.where(project => project.id.in(projectIds))
					.select("id", "title")
					.all()
	const titles = new Map(projects.map(project => [project.id, project.title] as const))

	return entries.map(entry => ({
		amount: entry.amount,
		createdAt: parseDbTimestamp(entry.createdAt),
		id: entry.id,
		kind: entry.kind,
		note: entry.note,
		projectTitle: entry.themeProjectId ? (titles.get(entry.themeProjectId) ?? null) : null,
	}))
}
