import { beforeAll, describe, expect, mock, test } from "bun:test"
import { createRouterClient, ORPCError } from "@orpc/server"
import { scheduledWeekFor } from "@/lib/config/program"
import { Phase, PhaseStatus, ReviewResult, Role, Theme } from "@/lib/enums"
import { DAY_MS, formatDbTimestamp } from "@/lib/time"

/**
 * Time staff give a maker past the design deadline lets them add hours and submit, through the real endpoints. Time the site gives on its own does not.
 *
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_maker_e2e bun --conditions=react-server test src/lib/staff-extension.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")

// GitHub, the Slack and Airtable follow-ups and Next's `after` are the only things stood in for.
if (scratch) {
	const server = await import("next/server")
	void mock.module("next/server", () => ({ ...server, after: () => undefined }))
	const repo = await import("@/lib/repo-checks")
	void mock.module("@/lib/repo-checks", () => ({ ...repo, checkRepo: () => Promise.resolve({ checks: [] }) }))
	const effects = await import("@/lib/submit-effects")
	void mock.module("@/lib/submit-effects", () => ({ ...effects, propagateSubmission: () => undefined }))
}

const { default: db } = await import("@/lib/prisma8")
const { isWeekOpen } = await import("@/lib/program")
const { phaseWeekWindow } = await import("@/lib/hackatime")
const { appRouter } = await import("@/lib/rpc/router")
const { getStoreSnapshot } = await import("@/lib/queries/store")
const { deriveTrail } = await import("@/lib/trail")

const suffix = Math.random().toString(36).slice(2, 8)
const until = new Date(Date.now() + 3 * DAY_MS)
const ago = (days: number): string => formatDbTimestamp(new Date(Date.now() - days * DAY_MS))

type Grant = "account" | "extra submission" | "late join" | "none" | "project" | "week"

/** "ok", or the code and message the endpoint refused with. */
async function outcome(call: PromiseLike<unknown>): Promise<string> {
	try {
		await call
		return "ok"
	} catch (err) {
		return err instanceof ORPCError ? `${err.code}: ${err.message}` : String(err)
	}
}

/** The endpoints, called as one signed-in person. */
const clientFor = (id: string, roles: Role[]) =>
	createRouterClient(appRouter, {
		context: {
			gate: { penalty: "none", roles, user: { email: `${id}@example.com`, id, image: null, name: id, timezone: null } },
		},
	})

describe.skipIf(!scratch)("time given past the design deadline", () => {
	const adminId = `staff-admin-${suffix}`

	const admin = clientFor(adminId, [Role.ADMIN])

	beforeAll(async () => {
		const settings = {
			buildSubmissionsLastDay: null,
			designSubmissionsLastDay: ago(5).slice(0, 10),
			eventStartDate: ago(40),
			programTimezone: "UTC",
			submissionsCloseAt: null,
			submissionsOpen: true,
		}
		await db.orm.public.ProgramSettings.upsert({
			conflictOn: { id: "singleton" },
			create: { id: "singleton", ...settings },
			update: settings,
		})
		await db.orm.public.User.create({ email: `${adminId}@example.com`, id: adminId })
		await db.orm.public.UserRole.create({ role: Role.ADMIN, userId: adminId })
	})

	async function makerWith(
		name: string,
		designStatus: PhaseStatus,
		handIns: number,
	): Promise<{ id: string; userId: string }> {
		const userId = `staff-${name.replaceAll(" ", "-")}-${suffix}`
		await db.orm.public.User.create({ email: `${userId}@example.com`, id: userId })
		const project = await db.orm.public.ThemeProject.create({
			coverImageKey: `covers/${userId}/cover.png`,
			description:
				"A small board of my own that reads a sensor and shows it on a row of lights, drawn and routed from scratch.",
			designStatus,
			githubRepo: "https://github.com/example/board",
			requestedTier: 1,
			theme: Theme.PCB,
			title: "Board",
			userId,
		})
		for (let n = 0; n < 3; n++)
			await db.orm.public.WorkSession.create({
				content: "Routed the board",
				effectiveDate: ago(36 - n).slice(0, 10),
				hoursClaimed: 6,
				hoursSource: "MANUAL",
				phase: Phase.DESIGN,
				themeProjectId: project.id,
				title: `Entry ${n}`,
				weekNumber: 1,
			})
		for (let n = 0; n < handIns; n++)
			await db.orm.public.PhaseSubmission.create({
				createdAt: ago(20 - n),
				phase: Phase.DESIGN,
				resolvedAt: ago(19.5 - n),
				resolvedResult: ReviewResult.RETURNED,
				scheduledWeek: 1,
				submittedInWeek: 1,
				themeProjectId: project.id,
			})
		return { id: project.id, userId }
	}

	async function give(grant: Grant, maker: { id: string; userId: string }): Promise<void> {
		const at = until.toISOString()
		if (grant === "project") await admin.admin.updateThemeProject({ id: maker.id, submissionExtensionUntil: at })
		if (grant === "week")
			await admin.admin.setWeekExtension({ id: maker.userId, submissionExtensionUntil: at, week: 1 })
		if (grant === "extra submission")
			await admin.admin.giveExtraSubmission({ id: maker.id, phase: Phase.DESIGN, reason: "Needs one more go at it" })
		if (grant === "account")
			await db.orm.public.User.where({ id: maker.userId }).updateAndCount({
				submissionExtensionUntil: formatDbTimestamp(until),
			})
		if (grant === "late join")
			await db.orm.public.WeekExtension.create({
				submissionExtensionUntil: formatDbTimestamp(until),
				userId: maker.userId,
				week: 1,
			})
	}

	async function tryBoth(maker: {
		id: string
		userId: string
	}): Promise<{ hours: string; submit: string; submitShown: boolean }> {
		const client = clientFor(maker.userId, [])
		const trail = deriveTrail(await getStoreSnapshot(maker.userId), Date.now())
		const week = trail.weeks.find(w => w.id === 1)
		const submitId = week?.checkpoints.find(c => c.kind === "submit")?.id ?? "missing"
		const hours = await outcome(
			client.projects.createSession({
				content: "Fixed the footprint",
				hoursClaimed: 2,
				id: maker.id,
				phase: Phase.DESIGN,
				title: "Fixes",
			}),
		)
		const submit = await outcome(
			client.projects.submit({
				changesSinceLast: "Fixed the footprint and the parts list",
				id: maker.id,
				phase: Phase.DESIGN,
			}),
		)
		return { hours, submit, submitShown: trail.isUnlocked(submitId) }
	}

	async function addHoursToOld(maker: { id: string; userId: string }): Promise<string> {
		const entry = await db.orm.public.WorkSession.where({ themeProjectId: maker.id }).select("id").firstOrThrow()
		return outcome(
			clientFor(maker.userId, []).projects.updateSession({ hoursClaimed: 7, id: maker.id, sessionId: entry.id }),
		)
	}

	for (const grant of ["project", "week", "extra submission"] as const)
		test(`staff give time on: ${grant}`, async () => {
			const maker = await makerWith(grant, PhaseStatus.update_requested, grant === "extra submission" ? 3 : 1)
			await give(grant, maker)
			expect(await tryBoth(maker)).toEqual({ hours: "ok", submit: "ok", submitShown: true })
			const { hours } = await db.orm.public.WorkSession.where({ themeProjectId: maker.id }).aggregate(a => ({
				hours: a.sum("hoursClaimed"),
			}))
			expect(hours).toBe(20)
			const row = await db.orm.public.ThemeProject.whereUnique({ id: maker.id }).select("designStatus").first()
			expect(row?.designStatus).toBe(PhaseStatus.in_review)
		})

	test("a design never submitted opens on a project extension too", async () => {
		const maker = await makerWith("draft", PhaseStatus.draft, 0)
		await give("project", maker)
		expect(await tryBoth(maker)).toEqual({ hours: "ok", submit: "ok", submitShown: true })
	})

	test("an old entry can be given more hours while the extension holds, and not without one", async () => {
		const extended = await makerWith("edit", PhaseStatus.update_requested, 1)
		await give("project", extended)
		expect(await addHoursToOld(extended)).toBe("ok")
		const shut = await makerWith("edit shut", PhaseStatus.update_requested, 1)
		expect(await addHoursToOld(shut)).toStartWith("WEEK_CLOSED")
	})

	for (const grant of ["none", "late join", "account"] as const)
		test(`stays shut with: ${grant}`, async () => {
			const maker = await makerWith(grant, PhaseStatus.update_requested, 1)
			await give(grant, maker)
			const result = await tryBoth(maker)
			expect(result.hours).toStartWith("WEEK_CLOSED")
			expect(result.submit).toStartWith("SUBMISSIONS_CLOSED")
			expect(result.submitShown).toBe(false)
		})

	test("taking the extension back shuts it again", async () => {
		const maker = await makerWith("cleared", PhaseStatus.update_requested, 1)
		await give("project", maker)
		await admin.admin.updateThemeProject({ id: maker.id, submissionExtensionUntil: null })
		expect((await tryBoth(maker)).hours).toStartWith("WEEK_CLOSED")
	})

	test("an extension taken back after approval is gone for good", async () => {
		for (const grant of ["project", "week"] as const) {
			const maker = await makerWith(`approved ${grant}`, PhaseStatus.update_requested, 1)
			await give(grant, maker)
			await db.orm.public.ThemeProject.where({ id: maker.id }).updateAndCount({ designStatus: PhaseStatus.approved })
			if (grant === "project") await admin.admin.updateThemeProject({ id: maker.id, submissionExtensionUntil: null })
			else await admin.admin.setWeekExtension({ id: maker.userId, submissionExtensionUntil: null, week: 1 })
			const row = await db.orm.public.ThemeProject.whereUnique({ id: maker.id }).select("designReopenedUntil").first()
			expect(row?.designReopenedUntil).toBeNull()
		}
	})

	test("one project's extension leaves the maker's other projects shut", async () => {
		const maker = await makerWith("two projects", PhaseStatus.update_requested, 1)
		const other = await db.orm.public.ThemeProject.create({
			designStatus: PhaseStatus.update_requested,
			theme: Theme.CAD,
			title: "Case",
			userId: maker.userId,
		})
		await give("project", maker)
		expect(await isWeekOpen(maker.userId, maker.id, scheduledWeekFor(Theme.PCB, Phase.DESIGN))).toBe(true)
		expect(await isWeekOpen(maker.userId, other.id, scheduledWeekFor(Theme.CAD, Phase.DESIGN))).toBe(false)
	})

	test("a week with no open project refuses an extension past the deadline", async () => {
		const maker = await makerWith("no project", PhaseStatus.rejected, 1)
		expect(await outcome(give("week", maker))).toStartWith("CONFLICT")
	})

	test("approval ends the design's Hackatime window, so the build keeps its own time", async () => {
		const maker = await makerWith("window", PhaseStatus.update_requested, 1)
		await give("project", maker)
		const before = await phaseWeekWindow(Theme.PCB, Phase.DESIGN, maker.userId, maker.id)
		expect(before?.toSeconds).toBe(Math.floor(until.getTime() / 1000))
		const approvedAt = new Date(Date.now() - DAY_MS)
		await db.orm.public.ThemeProject.where({ id: maker.id }).updateAndCount({
			designReviewedAt: formatDbTimestamp(approvedAt),
			designStatus: PhaseStatus.approved,
		})
		const after = await phaseWeekWindow(Theme.PCB, Phase.DESIGN, maker.userId, maker.id)
		expect(after?.toSeconds).toBe(Math.floor(approvedAt.getTime() / 1000))
	})

	test("a rejected design is not reopened by an extension", async () => {
		const maker = await makerWith("rejected", PhaseStatus.rejected, 1)
		await give("project", maker)
		const row = await db.orm.public.ThemeProject.whereUnique({ id: maker.id }).select("designReopenedUntil").first()
		expect(row?.designReopenedUntil).toBeNull()
		expect((await tryBoth(maker)).submit).not.toBe("ok")
	})
})
