import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { HoursSource, Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import type { LapseTimelapse } from "@/lib/lapse"
import db from "@/lib/prisma8"

/**
 * What a decision freezes and pays, driven through the real decision path with Hackatime and Lapse stood in.
 *
 * Runs only against a throwaway, migrated `*_e2e` database: `DATABASE_URL=postgresql://…/halflife_review_e2e bun test --conditions=react-server src/lib/review-money.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")

const HOUR = 3600
/** When the maker's sitting starts, in epoch seconds. */
const START = Date.UTC(2026, 10, 2, 12) / 1000
const outside = {
	account: [] as LapseTimelapse[],
	lapseReads: 0,
	/** Hours Hackatime has tracked without a break since `START`. */
	trackedHours: 10,
}

const hackatime = { ...(await import("@/lib/hackatime")) }
const lapse = { ...(await import("@/lib/lapse")) }
void mock.module("@/lib/hackatime", () => ({
	...hackatime,
	fetchProjectSeconds: (_user: string, _project: string, window: { fromSeconds: number; toSeconds: number }) =>
		Promise.resolve({
			seconds: Math.max(
				0,
				Math.min(window.toSeconds, START + outside.trackedHours * HOUR) - Math.max(window.fromSeconds, START),
			),
			stale: false,
		}),
	phaseWeekWindow: () => Promise.resolve({ fromSeconds: START - 24 * HOUR, toSeconds: START + 144 * HOUR }),
}))
void mock.module("@/lib/lapse", () => ({
	...lapse,
	listMyTimelapses: () => {
		outside.lapseReads++
		return Promise.resolve({ nextCursor: null, timelapses: outside.account })
	},
}))

const { getHoursBreakdown } = await import("@/lib/hours")
const { reviewBreakdown } = await import("@/lib/hours-decision")
const { finalizeReview } = await import("@/lib/review-finalize")

const clip = (id: string, startHour: number, hours: number): LapseTimelapse => ({
	createdAt: (START + startHour * HOUR) * 1000,
	durationSeconds: hours * HOUR,
	hackatimeProject: "tracked",
	id,
	ownerId: "lapse-maker",
	playbackUrl: null,
	thumbnailUrl: null,
	title: id,
	visibility: "PUBLIC",
})

const users: string[] = []
const newUser = async (): Promise<string> => {
	const id = `review-money-${crypto.randomUUID().slice(0, 8)}`
	await db.orm.public.User.create({
		email: `${id}@example.com`,
		hackatimeUserId: id,
		id,
		verificationStatus: "verified",
	})
	users.push(id)
	return id
}

interface Ship {
	linkId: string
	projectId: string
	sessionId: string
	submissionId: string
	userId: string
}

/** A design in review: one 2h entry backed by `attached`, and one Hackatime link nothing has synced yet. */
async function handIn(attached: LapseTimelapse, dated = true): Promise<Ship> {
	const userId = await newUser()
	const project = await db.orm.public.ThemeProject.create({
		designStatus: PhaseStatus.in_review,
		requestedTier: 1,
		theme: Theme.PCB,
		userId,
	})
	const session = await db.orm.public.WorkSession.create({
		content: "",
		hoursClaimed: 2,
		hoursSource: HoursSource.MANUAL,
		phase: Phase.DESIGN,
		themeProjectId: project.id,
		title: "Entry",
	})
	await db.orm.public.SessionTimelapse.create({
		coveredSeconds: attached.durationSeconds,
		externalId: `${userId}-${attached.id}`,
		hackatimeProject: attached.hackatimeProject,
		recordedAt: dated ? new Date(attached.createdAt).toISOString().slice(0, -1) : null,
		workSessionId: session.id,
	})
	outside.account = [{ ...attached, id: `${userId}-${attached.id}` }, ...outside.account]
	const link = await db.orm.public.HackatimeLink.create({
		hackatimeProject: "tracked",
		phase: Phase.DESIGN,
		themeProjectId: project.id,
	})
	const submission = await db.orm.public.PhaseSubmission.create({ phase: Phase.DESIGN, themeProjectId: project.id })
	return { linkId: link.id, projectId: project.id, sessionId: session.id, submissionId: submission.id, userId }
}

const approve = (ship: Ship, reviewerId: string, more: Partial<Parameters<typeof finalizeReview>[0]> = {}) =>
	finalizeReview({
		feedback: "Nice",
		result: ReviewResult.APPROVED,
		reviewerEmail: null,
		reviewerId,
		reviewerName: "Reviewer",
		submissionId: ship.submissionId,
		tier: 1,
		...more,
	})

describe.skipIf(!scratch)("what a decision pays", () => {
	beforeEach(() => {
		outside.account = []
		outside.lapseReads = 0
		outside.trackedHours = 10
	})
	afterAll(async () => {
		for (const id of users) await db.orm.public.User.where({ id }).deleteAndCount()
	})

	// 10h tracked and a 2h entry, less the attached clip's 2h: 10h before anything unattached is counted.
	test.each([
		["nothing unattached", [], true, 10],
		["an unattached recording of its own", [clip("orphan", 5, 3)], true, 7],
		["an unattached recording running into the attached one", [clip("orphan", 1, 3)], true, 8],
		["an attached recording stored with no start", [], false, 10],
	] as const)("freezes the live total: %s", async (_name, account, dated, expected) => {
		outside.account = [...account]
		const ship = await handIn(clip("attached", 0, 2), dated)
		expect((await approve(ship, await newUser())).approvedHours).toBe(expected)
		expect(outside.lapseReads).toBe(1)
	})

	test("the review screen shows the total the approval pays", async () => {
		outside.account = [clip("orphan", 1, 3)]
		const ship = await handIn(clip("attached", 0, 2))
		await getHoursBreakdown(ship.projectId, Phase.DESIGN, { live: true })
		// Recorded after that sync, so nothing has measured it.
		outside.account = [...outside.account, clip("late", 8, 1)]
		const shown = await reviewBreakdown(ship.projectId, Phase.DESIGN)
		expect(shown).toMatchObject({ computedTotal: 7, hackatimeOverlapUnknown: false })
		expect((await approve(ship, await newUser())).approvedHours).toBe(shown.computedTotal)
	})
})
