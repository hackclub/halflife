import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { lockUserCredit } from "@/lib/currency"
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
// Nothing here may reach Airtable, Slack or Robert, whatever the environment holds.
void mock.module("@/lib/review-publish", () => ({
	publishHeldApproval: () => Promise.resolve(),
	publishReviewDecision: () => Promise.resolve(),
}))

const { getHoursBreakdown } = await import("@/lib/hours")
const { reviewBreakdown } = await import("@/lib/hours-decision")
const { applyDeferredBuildApproval, assertReplacementAllowed, finalizeReview } = await import("@/lib/review-finalize")
const { deferBuildApproval } = await import("@/lib/review-deferred")
const { adjustDecidedHours } = await import("@/lib/review-hours")
const { reversedPaidApproval, takeBackDecision } = await import("@/lib/review-reversal")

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

/** 2h journalled and 8h of Hackatime approved, then 4h more tracked and synced. */
async function approvedThenGrown(): Promise<{ reviewer: { email: null; id: string }; ship: Ship }> {
	const ship = await handIn(clip("attached", 0, 2))
	const reviewer = { email: null, id: await newUser() }
	await approve(ship, reviewer.id)
	outside.trackedHours = 14
	await db.orm.public.HackatimeLink.where({ id: ship.linkId }).updateFirst({ cachedSeconds: 14 * HOUR })
	return { reviewer, ship }
}
const cutEntry = (ship: Ship) => [{ comments: "Shorter", hoursApproved: 1, id: ship.sessionId }]

/** What a call was refused with, or null when it went through. */
async function refusal(call: Promise<unknown>): Promise<unknown> {
	try {
		await call
		return null
	} catch (err) {
		return err
	}
}

describe.skipIf(!scratch)("what a decision pays", () => {
	beforeEach(() => {
		outside.account = []
		outside.lapseReads = 0
		outside.trackedHours = 10
	})
	afterAll(async () => {
		for (const userId of users) await db.orm.public.ThemeProject.where({ userId }).deleteAndCount()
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

	test("a kept build approval goes with the return that replaced it", async () => {
		const reviewer = { email: null, id: await newUser() }
		const userId = await newUser()
		const project = await db.orm.public.ThemeProject.create({
			buildStatus: PhaseStatus.in_review,
			designStatus: PhaseStatus.in_review,
			theme: Theme.PCB,
			userId,
		})
		const { id: submissionId } = await db.orm.public.PhaseSubmission.create({
			phase: Phase.BUILD,
			themeProjectId: project.id,
		})
		const decision = {
			feedback: "Nice",
			result: ReviewResult.APPROVED,
			reviewerEmail: null,
			reviewerId: reviewer.id,
			reviewerName: null,
			submissionId,
		}
		await deferBuildApproval(decision, {
			deflationReason: null,
			feedback: "Nice",
			justification: null,
			reason: null,
			reviewerEmail: null,
		})
		await finalizeReview({ ...decision, feedback: "Not yet", result: ReviewResult.RETURNED })
		await takeBackDecision(submissionId, reviewer)
		await db.orm.public.ThemeProject.where({ id: project.id }).updateFirst({ designStatus: PhaseStatus.approved })
		await applyDeferredBuildApproval(project.id)
		const after = await db.orm.public.ThemeProject.whereUnique({ id: project.id }).select("buildStatus").first()
		expect(after?.buildStatus).toBe(PhaseStatus.in_review)
	})

	test("a paid approval taken back with nothing in its place is known until a decision replaces it", async () => {
		const ship = await handIn(clip("attached", 0, 2))
		const reviewer = { email: null, id: await newUser() }
		await approve(ship, reviewer.id, { holdForT2: true })
		await takeBackDecision(ship.submissionId, reviewer)
		// Held for T2, so nothing was paid and the maker never heard of it.
		expect(await reversedPaidApproval(ship.submissionId)).toBeNull()

		await approve(ship, reviewer.id)
		expect(await reversedPaidApproval(ship.submissionId)).toBeNull()
		await takeBackDecision(ship.submissionId, reviewer)
		expect(await reversedPaidApproval(ship.submissionId)).toBe(Phase.DESIGN)

		await approve(ship, reviewer.id, { result: ReviewResult.RETURNED })
		await takeBackDecision(ship.submissionId, reviewer)
		expect(await reversedPaidApproval(ship.submissionId)).toBeNull()
	})

	test("a take-back waits for the maker's lock and then judges what it finds", async () => {
		const ship = await handIn(clip("attached", 0, 2))
		const reviewer = { email: null, id: await newUser() }
		await approve(ship, reviewer.id)
		const { promise: locked, resolve: onLocked } = Promise.withResolvers<void>()
		const { promise: release, resolve: onRelease } = Promise.withResolvers<void>()
		const sending = db.transaction(async tx => {
			await lockUserCredit(tx, ship.userId)
			onLocked()
			await release
			await tx.orm.public.SubmissionReview.where({ submissionId: ship.submissionId }).updateAll({
				unifiedApprovedAt: new Date().toISOString().slice(0, -1),
			})
		})
		await locked
		const takingBack = refusal(takeBackDecision(ship.submissionId, reviewer))
		await Bun.sleep(200)
		onRelease()
		await sending
		expect(await takingBack).toMatchObject({ code: "CONFLICT" })
	})

	test("a replacement is refused for what the approval would be refused for", async () => {
		const ship = await handIn(clip("attached", 0, 2))
		const reviewerId = await newUser()
		const input = {
			enforceClaimCeiling: true,
			feedback: "Better",
			result: ReviewResult.APPROVED,
			reviewerEmail: null,
			reviewerId,
			reviewerName: null,
			submissionId: ship.submissionId,
			tier: 1,
		}
		await approve(ship, reviewerId)
		expect(await refusal(assertReplacementAllowed(input))).toBeNull()
		expect(await refusal(assertReplacementAllowed({ ...input, hoursOverride: 11 }))).toMatchObject({
			code: "FORBIDDEN",
		})
		expect(await refusal(assertReplacementAllowed({ ...input, tier: 2 }))).toMatchObject({ code: "FORBIDDEN" })
		// Its imported tier goes with the take-back, so it cannot be the ceiling of what replaces it.
		await db.orm.public.ThemeProject.where({ id: ship.projectId }).updateFirst({ requestedTier: null, tier: 2 })
		expect(await refusal(assertReplacementAllowed({ ...input, tier: 2 }))).toMatchObject({ code: "FORBIDDEN" })
	})

	describe("adjusting an approval", () => {
		test("a cut leaves out Hackatime time tracked since", async () => {
			const { reviewer, ship } = await approvedThenGrown()
			const shown = await reviewBreakdown(ship.projectId, Phase.DESIGN, { asDecided: true })
			expect(shown.computedTotal).toBe(10)
			const cut = await adjustDecidedHours(ship.submissionId, reviewer, cutEntry(ship), { canExceedClaim: false })
			expect(cut.approvedHours).toBe(9)
			const ledger = await db.orm.public.LedgerEntry.where({ themeProjectId: ship.projectId }).select("amount").all()
			// Tier 1 funds 6h, so 9h pays three.
			expect(ledger.reduce((sum, row) => sum + row.amount, 0)).toBe(15)
		})

		test("an approval that recorded nothing per link is held to the hours it froze", async () => {
			const { reviewer, ship } = await approvedThenGrown()
			await db.orm.public.HackatimeLink.where({ id: ship.linkId }).updateFirst({ claimedSecondsAtReview: null })
			const cut = await adjustDecidedHours(ship.submissionId, reviewer, cutEntry(ship), { canExceedClaim: false })
			expect(cut.approvedHours).toBe(9)
		})

		test("a link can be raised past its approved time only with MANAGE_CREDIT", async () => {
			const { reviewer, ship } = await approvedThenGrown()
			const hackatimeRaise = [{ hoursApproved: 12, id: ship.linkId }]
			const refused = await refusal(
				adjustDecidedHours(ship.submissionId, reviewer, [], {
					canExceedClaim: false,
					hackatime: hackatimeRaise,
				}),
			)
			expect(refused).toMatchObject({ code: "FORBIDDEN" })
			const raised = await adjustDecidedHours(ship.submissionId, reviewer, [], {
				canExceedClaim: true,
				hackatime: hackatimeRaise,
			})
			expect(raised.approvedHours).toBe(14)
		})

		test("an unmeasured overlap refuses the entries' total but not a whole-project time", async () => {
			const { reviewer, ship } = await approvedThenGrown()
			await db.orm.public.HackatimeLink.where({ id: ship.linkId }).updateFirst({
				cachedOverlap: null,
				claimedSecondsAtReview: null,
			})
			const refused = await refusal(
				adjustDecidedHours(ship.submissionId, reviewer, cutEntry(ship), { canExceedClaim: false }),
			)
			expect(refused).toMatchObject({ code: "HACKATIME_OVERLAP_UNKNOWN" })
			const whole = await adjustDecidedHours(ship.submissionId, reviewer, [], {
				canExceedClaim: false,
				project: { hours: 7, note: "Padding" },
			})
			expect(whole.approvedHours).toBe(7)
		})

		test("work after a reviewer's cut becomes part of the approved figure", async () => {
			const ship = await handIn(clip("attached", 0, 2))
			const reviewer = { email: null, id: await newUser() }
			await db.orm.public.HackatimeLink.where({ id: ship.linkId }).updateFirst({
				claimedSecondsAtReview: 6 * HOUR,
				hoursApproved: 5,
			})
			// 5h kept of the 6h there was, and 2h tracked since: 7h, with the 2h entry.
			expect((await approve(ship, reviewer.id)).approvedHours).toBe(9)
			outside.trackedHours = 14
			await db.orm.public.HackatimeLink.where({ id: ship.linkId }).updateFirst({ cachedSeconds: 14 * HOUR })
			const cut = await adjustDecidedHours(ship.submissionId, reviewer, cutEntry(ship), { canExceedClaim: false })
			expect(cut.approvedHours).toBe(8)
		})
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
