import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import db from "@/lib/prisma8"
import { findHelpTickets, listHelpTickets } from "@/lib/queries/admin-tickets"

/**
 * Runs only against a throwaway `*_e2e` database with no help tickets of its own.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_tickets_e2e bun --conditions=react-server test src/lib/queries/admin-tickets.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const ts = (day: number): string => `${suffix}.${day}`
const since = new Date("2090-01-01T00:00:00Z")

/** Every open ticket the options match, read two at a time. */
const pages = async (opts: Parameters<typeof listHelpTickets>[1]): Promise<string[]> => {
	const seen: string[] = []
	let cursor: string | undefined
	do {
		const page = await listHelpTickets("open", { ...opts, cursor, limit: 2 })
		seen.push(...page.items.map(item => item.helpTs))
		cursor = page.nextCursor ?? undefined
	} while (cursor)
	return seen
}

describe.skipIf(!scratch)("help ticket search", () => {
	beforeAll(async () => {
		for (const day of [1, 2, 3, 4])
			await db.orm.public.HelpTicket.create({
				authorSlackId: `U${suffix}`,
				createdAt: `2090-01-0${day} 10:00:00.000`,
				helpChannel: "CHELP",
				helpTs: ts(day),
				resolvedAt: day === 4 ? "2090-01-05 10:00:00.000" : null,
			})
	})

	afterAll(async () => {
		await db.orm.public.HelpTicket.where({ authorSlackId: `U${suffix}` }).deleteAll()
	})

	test("open tickets page oldest first by default", async () => {
		expect(await pages({ since })).toEqual([ts(1), ts(2), ts(3)])
	})

	test("open tickets page newest first when asked", async () => {
		expect(await pages({ order: "newest", since })).toEqual([ts(3), ts(2), ts(1)])
	})

	test("since keeps tickets asked at or after it", async () => {
		expect(await pages({ since: new Date("2090-01-02T10:00:00Z") })).toEqual([ts(2), ts(3)])
	})

	test("lookup finds open and closed tickets and skips unknown ones", async () => {
		const found = await findHelpTickets([ts(1), ts(4), "nothing"])
		expect(found.map(item => [item.helpTs, item.resolvedAt !== null])).toEqual([
			[ts(4), true],
			[ts(1), false],
		])
	})
})
