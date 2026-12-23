import { beforeAll, describe, expect, test } from "bun:test"
import { Phase, Theme } from "@/lib/enums"
import { phaseWeekWindow } from "@/lib/hackatime"
import db from "@/lib/prisma8"
import { isWeekOpen } from "@/lib/program"
import { DAY_MS, formatDbTimestamp } from "@/lib/time"

/**
 * Each of the three grants reopens a passed week, for the journal and for Hackatime alike.
 *
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_maker_e2e bun --conditions=react-server test src/lib/week-close.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const until = new Date(Date.now() + 3 * DAY_MS)
const submissionExtensionUntil = formatDbTimestamp(until)

describe.skipIf(!scratch)("a maker's week close", () => {
	beforeAll(async () => {
		const settings = {
			buildSubmissionsLastDay: null,
			designSubmissionsLastDay: null,
			eventStartDate: formatDbTimestamp(new Date(Date.now() - 20 * DAY_MS)),
			programTimezone: "UTC",
		}
		await db.orm.public.ProgramSettings.upsert({
			conflictOn: { id: "singleton" },
			create: { id: "singleton", ...settings },
			update: settings,
		})
	})

	for (const grant of ["none", "user", "project", "week"])
		test(`with a grant on: ${grant}`, async () => {
			const userId = `close-${grant}-${suffix}`
			await db.orm.public.User.create({
				email: `${userId}@example.com`,
				id: userId,
				...(grant === "user" ? { submissionExtensionUntil } : {}),
			})
			const project = await db.orm.public.ThemeProject.create({
				theme: Theme.PCB,
				title: "PCB",
				userId,
				...(grant === "project" ? { submissionExtensionUntil } : {}),
			})
			if (grant === "week") await db.orm.public.WeekExtension.create({ submissionExtensionUntil, userId, week: 1 })

			const window = await phaseWeekWindow(Theme.PCB, Phase.DESIGN, userId, project.id)
			const reachesGrant = window?.toSeconds === Math.floor(until.getTime() / 1000)
			expect(await isWeekOpen(userId, project.id, 1)).toBe(grant !== "none")
			expect(reachesGrant).toBe(grant !== "none")
		})
})
