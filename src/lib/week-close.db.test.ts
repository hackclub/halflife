import { beforeAll, describe, expect, test } from "bun:test"
import { Phase, Theme } from "@/lib/enums"
import { phaseWeekWindow } from "@/lib/hackatime"
import db from "@/lib/prisma8"
import { isWeekOpen } from "@/lib/program"
import { DAY_MS, formatDbTimestamp } from "@/lib/time"

/**
 * Past the design deadline, a passed design week reopens for a reopening and for nothing else, for the journal and for Hackatime alike.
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
			// Behind us, so a grant has to reach past it.
			designSubmissionsLastDay: formatDbTimestamp(new Date(Date.now() - 5 * DAY_MS)).slice(0, 10),
			eventStartDate: formatDbTimestamp(new Date(Date.now() - 20 * DAY_MS)),
			programTimezone: "UTC",
		}
		await db.orm.public.ProgramSettings.upsert({
			conflictOn: { id: "singleton" },
			create: { id: "singleton", ...settings },
			update: settings,
		})
	})

	for (const grant of ["none", "user", "project", "week", "reopened"])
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
				...(grant === "reopened" ? { designReopenedUntil: submissionExtensionUntil } : {}),
			})
			if (grant === "week") await db.orm.public.WeekExtension.create({ submissionExtensionUntil, userId, week: 1 })

			const window = await phaseWeekWindow(Theme.PCB, Phase.DESIGN, userId, project.id)
			const reachesGrant = window?.toSeconds === Math.floor(until.getTime() / 1000)
			const reopens = grant === "reopened"
			expect(await isWeekOpen(userId, project.id, 1)).toBe(reopens)
			expect(reachesGrant).toBe(reopens)
		})
})
