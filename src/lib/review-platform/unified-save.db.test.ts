import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { UNIFIED_EDITABLE } from "@/lib/airtable/unified-overrides"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"

/**
 * A T2 send whose approval is taken back part-way, with Airtable stood in.
 *
 * Runs only against a throwaway, migrated `*_e2e` database, as `review-money.db.test.ts` does.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")

const airtable = {
	failures: [] as string[],
	/** Runs while the row's values are being worked out, before anything is applied. */
	onGenerate: (): Promise<unknown> => Promise.resolve(),
	/** Runs while the row's status is being written, before the tick. */
	onStatus: (): Promise<unknown> => Promise.resolve(),
	/** Runs while the row's tick is being written. */
	onTick: (): Promise<unknown> => Promise.resolve(),
	published: 0,
	ticks: [] as unknown[],
}

const real = {
	decision: { ...(await import("@/lib/airtable/review-decision")) },
	generated: { ...(await import("@/lib/review-platform/unified-generated")) },
	notifications: { ...(await import("@/lib/notifications")) },
	probe: { ...(await import("@/lib/airtable/field-probe")) },
	repo: { ...(await import("@/lib/repo-checks")) },
	server: { ...(await import("next/server")) },
	sync: { ...(await import("@/lib/airtable/sync")) },
	ysws: { ...(await import("@/lib/airtable/ysws")) },
}
void mock.module("@/lib/airtable/review-decision", () => ({
	...real.decision,
	recordMirrorFailure: (_project: string, _phase: string, _status: string, detail: string) => {
		airtable.failures.push(detail)
		return Promise.resolve()
	},
	syncReviewDecisionToYsws: async () => {
		await airtable.onStatus()
		return { updated: true }
	},
}))
void mock.module("@/lib/airtable/ysws", () => ({
	...real.ysws,
	updateYswsRecord: async (_id: string, cells: { [_: string]: unknown }) => {
		const tick = Object.values(cells).find(value => typeof value === "boolean")
		airtable.ticks.push(tick)
		if (tick) await airtable.onTick()
		return { ok: true }
	},
}))
void mock.module("@/lib/airtable/sync", () => ({ ...real.sync, lastRecordId: () => Promise.resolve("rec1") }))
void mock.module("@/lib/airtable/field-probe", () => ({ ...real.probe, columnExists: () => Promise.resolve(false) }))
void mock.module("@/lib/review-platform/unified-generated", () => ({
	...real.generated,
	airtableProblem: () => Promise.resolve(null),
	approvalJustification: () => Promise.resolve("Checked"),
	generatedValues: async () => {
		await airtable.onGenerate()
		return { fields: Object.fromEntries(UNIFIED_EDITABLE.map(key => [key, ""])), screenshots: [] }
	},
}))
void mock.module("@/lib/repo-checks", () => ({ ...real.repo, signedGithubAttachments: () => Promise.resolve({}) }))
void mock.module("@/lib/notifications", () => ({
	...real.notifications,
	notifyApprovalSentOn: () => Promise.resolve(),
}))
void mock.module("next/server", () => ({ ...real.server, after: (run: () => unknown) => void run() }))
void mock.module("@/lib/review-publish", () => ({
	publishHeldApproval: () => Promise.resolve(),
	publishReviewDecision: () => {
		airtable.published++
		return Promise.resolve()
	},
}))

const { addUnifiedNote, setUnifiedNoteResolved } = await import("@/lib/review-platform/unified-notes")
const { saveUnifiedReview } = await import("@/lib/review-platform/unified-save")

const users: string[] = []
async function newUser(): Promise<string> {
	const id = `unified-save-${crypto.randomUUID().slice(0, 8)}`
	await db.orm.public.User.create({ email: `${id}@example.com`, id })
	users.push(id)
	return id
}

/** A design approval held for T2. */
async function heldApproval(): Promise<{ adminId: string; reviewId: string; userId: string }> {
	const [adminId, reviewerId, userId] = [await newUser(), await newUser(), await newUser()]
	const project = await db.orm.public.ThemeProject.create({
		designStatus: PhaseStatus.in_review,
		theme: Theme.PCB,
		userId,
	})
	const submission = await db.orm.public.PhaseSubmission.create({
		phase: Phase.DESIGN,
		resolvedAt: new Date().toISOString().slice(0, -1),
		resolvedResult: ReviewResult.APPROVED,
		themeProjectId: project.id,
	})
	const review = await db.orm.public.SubmissionReview.create({
		feedback: "Nice",
		frozenApprovedHours: 5,
		frozenBankedCoins: 0,
		frozenGrantUsd: 0,
		frozenSpendableCoins: 0,
		frozenTier: 1,
		result: ReviewResult.APPROVED,
		reviewerId,
		submissionId: submission.id,
	})
	return { adminId, reviewId: review.id, userId }
}

const send = (approval: { adminId: string; reviewId: string }): Promise<{ sent: boolean }> =>
	saveUnifiedReview(approval.reviewId, approval.adminId, {
		approve: true,
		fields: {},
		screenshots: ["https://example.com/a.png"],
	})
async function invalidate(id: string): Promise<void> {
	await db.orm.public.SubmissionReview.where({ id }).updateAll({ invalidated: true })
}
const stampOf = async (id: string): Promise<string | null | undefined> =>
	(await db.orm.public.SubmissionReview.whereUnique({ id }).select("unifiedApprovedAt").first())?.unifiedApprovedAt

async function refusal(call: Promise<unknown>): Promise<unknown> {
	try {
		await call
		return null
	} catch (err) {
		return err
	}
}

describe.skipIf(!scratch)("saveUnifiedReview", () => {
	beforeEach(() => {
		airtable.failures = []
		airtable.onGenerate = () => Promise.resolve()
		airtable.onStatus = () => Promise.resolve()
		airtable.onTick = () => Promise.resolve()
		airtable.published = 0
		airtable.ticks = []
	})
	afterAll(async () => {
		for (const userId of users) await db.orm.public.ThemeProject.where({ userId }).deleteAndCount()
		for (const id of users) await db.orm.public.User.where({ id }).deleteAndCount()
	})

	test("sends and stamps an approval that stands", async () => {
		const approval = await heldApproval()
		expect(await send(approval)).toEqual({ sent: true })
		expect(airtable).toMatchObject({ failures: [], published: 1, ticks: [true] })
		expect(await stampOf(approval.reviewId)).toBeTruthy()
	})

	test("a second admin's save does not write over a row that was sent while theirs was loading", async () => {
		const approval = await heldApproval()
		airtable.onGenerate = async () => {
			airtable.onGenerate = () => Promise.resolve()
			await send(approval)
		}
		expect(await refusal(send(approval))).toMatchObject({ code: "ALREADY_RESOLVED" })
		expect(airtable.ticks).toEqual([true])
	})

	test("an admin cannot add or resolve a T2 note on their own project", async () => {
		const { adminId, reviewId, userId } = await heldApproval()
		expect(await refusal(addUnifiedNote(reviewId, userId, { body: "Fine", kind: "note" }))).toMatchObject({
			code: "FORBIDDEN",
		})
		const { id } = await addUnifiedNote(reviewId, adminId, { body: "Check this", kind: "note" })
		expect(await refusal(setUnifiedNoteResolved(id, userId, true))).toMatchObject({ code: "FORBIDDEN" })
		expect(await refusal(setUnifiedNoteResolved(id, adminId, true))).toBeNull()
	})

	test("never ticks a row whose approval was taken back before the tick", async () => {
		const approval = await heldApproval()
		airtable.onStatus = () => invalidate(approval.reviewId)
		expect(await refusal(send(approval))).toMatchObject({ code: "CONFLICT" })
		expect(airtable.ticks).toEqual([])
		expect(airtable.failures).toHaveLength(1)
		expect(airtable.published).toBe(0)
	})

	test("unticks and records a row whose approval was taken back during the tick", async () => {
		const approval = await heldApproval()
		airtable.onTick = () => invalidate(approval.reviewId)
		expect(await refusal(send(approval))).toMatchObject({ code: "CONFLICT" })
		expect(airtable.ticks).toEqual([true, false])
		expect(airtable.failures).toHaveLength(1)
		expect(airtable.published).toBe(0)
		expect(await stampOf(approval.reviewId)).toBeNull()
	})
})
