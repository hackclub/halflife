import { beforeAll, describe, expect, test } from "bun:test"
import { Theme } from "@/lib/enums"
import { getOnboardingState } from "@/lib/onboarding"
import db from "@/lib/prisma8"
import { DAY_MS, formatDbTimestamp } from "@/lib/time"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_maker_e2e bun --conditions=react-server test src/lib/onboarding.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const daysAgo = (days: number): string => formatDbTimestamp(new Date(Date.now() - days * DAY_MS))

const maker = async (name: string, user: { onboardingCompletedAt?: string; suspendedUntil?: string } = {}) => {
	const id = `late-${name}-${suffix}`
	await db.orm.public.User.create({ email: `${id}@example.com`, id, ...user })
	return id
}
const project = (userId: string, createdAt: string) =>
	db.orm.public.ThemeProject.create({ createdAt, theme: Theme.PCB, title: "PCB", userId })
const windows = async (userId: string): Promise<number[]> =>
	(await db.orm.public.WeekExtension.where({ userId }).select("week").all())
		.map(row => row.week)
		.toSorted((a, b) => a - b)

describe.skipIf(!scratch)("late-joiner windows", () => {
	beforeAll(async () => {
		// Seven weeks in, so PCB's design week has closed and the build weeks, which close together, have not.
		const settings = {
			buildSubmissionsLastDay: null,
			designSubmissionsLastDay: null,
			eventStartDate: daysAgo(49),
			programTimezone: "UTC",
		}
		await db.orm.public.ProgramSettings.upsert({
			conflictOn: { id: "singleton" },
			create: { id: "singleton", ...settings },
			update: settings,
		})
	})

	test("a maker who has finished onboarding is given nothing by a read", async () => {
		const id = await maker("done", { onboardingCompletedAt: daysAgo(1) })
		await project(id, daysAgo(1))
		await getOnboardingState(id)
		expect(await windows(id)).toEqual([])
	})

	test("a maker who was here while the week was open is given nothing", async () => {
		const id = await maker("early")
		await project(id, daysAgo(48))
		await getOnboardingState(id)
		expect(await windows(id)).toEqual([])
	})

	test("a late joiner whose project was made under a penalty gets the windows once it lifts", async () => {
		const id = await maker("penalized", { suspendedUntil: formatDbTimestamp(new Date(Date.now() + DAY_MS)) })
		await project(id, daysAgo(0))
		await getOnboardingState(id)
		expect(await windows(id)).toEqual([])
		await db.orm.public.User.where({ id }).updateFirst({ suspendedUntil: null })
		await getOnboardingState(id)
		expect(await windows(id)).toEqual([1])
	})

	test("a late joiner's first read opens the weeks that have closed", async () => {
		const id = await maker("first")
		const state = await getOnboardingState(id)
		expect((await windows(id)).length).toBeGreaterThan(0)
		expect(state.lateJoinerUntil).not.toBeNull()
	})
})
