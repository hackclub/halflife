import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { z } from "zod"
import {
	findOutstandingDecisions,
	replayDecisionByHand,
	replayOutstandingDecisions,
} from "@/lib/airtable/decision-replay"
import { markHeldApproval, mirrorReviewDecision } from "@/lib/airtable/review-decision"
import { fieldKey, YSWS_REVIEW_STATUS, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { AuditAction, Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"

/**
 * Runs only against a throwaway `*_e2e` database, with a stand-in for Airtable.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_replay_e2e bun --conditions=react-server test src/lib/airtable/decision-replay.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const STATUS = fieldKey(YSWS_SUBMISSION.fields.reviewStatus)
const NOTE = fieldKey(YSWS_SUBMISSION.fields.reviewerNotes)
const realFetch = globalThis.fetch
const realKeys = { AIRTABLE_API_KEY: process.env.AIRTABLE_API_KEY, AIRTABLE_BASE_ID: process.env.AIRTABLE_BASE_ID }
const userId = "replay-maker"
const id = "replay-project"

const cells = z.record(z.string(), z.unknown())
const Body = z.object({ records: z.array(z.object({ fields: cells, id: z.string().optional() })) })
let rows = new Map<string, z.infer<typeof cells>>()
let mode: "refusing" | "up" | "down" = "up"
/** Every status a row moved to, which is what Loops would email about. */
let statuses: unknown[] = []
/** Runs once, during the next read of a row: a change landing while a replay is being built. */
let duringRead: (() => Promise<unknown>) | null = null

const answer = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }))

async function airtable(url: string | URL | Request, init?: RequestInit): Promise<Response> {
	const last = new URL(String(url instanceof Request ? url.url : url)).pathname.split("/").at(-1) ?? ""
	if (init?.method !== "PATCH" && init?.method !== "POST") {
		if (!last.startsWith("rec")) return answer({ records: [] })
		const change = duringRead
		duringRead = null
		await change?.()
		const fields = rows.get(last)
		return fields ? answer({ fields, id: last }) : answer({ error: "NOT_FOUND" }, 404)
	}
	if (mode === "down") return Promise.reject(new Error("connect timeout"))
	if (mode === "refusing") return answer({ error: { message: "no", type: "INVALID_VALUE_FOR_COLUMN" } }, 422)
	const { records } = Body.parse(JSON.parse(typeof init.body === "string" ? init.body : "{}"))
	const written = records.map(record => {
		const rowId = record.id ?? `rec${rows.size + 1}`
		const before = rows.get(rowId)
		const status = record.fields[STATUS]
		if (status !== undefined && status !== before?.[STATUS]) statuses.push(status)
		rows.set(rowId, { ...before, ...record.fields })
		return { fields: record.fields, id: rowId }
	})
	return answer({ records: written })
}

const setPhase = (designStatus: PhaseStatus, designReviewComments: string | null) =>
	db.orm.public.ThemeProject.where({ id }).updateFirst({ designReviewComments, designStatus })

/** A hand-in decided in Postgres, as the review console leaves it before its mirror runs. */
async function decide(result: ReviewResult, phase: PhaseStatus, note: string): Promise<void> {
	const handIn = await db.orm.public.PhaseSubmission.create({
		phase: Phase.DESIGN,
		resolvedAt: "2026-12-01 00:00:00.000",
		resolvedResult: result,
		themeProjectId: id,
	})
	await db.orm.public.SubmissionReview.create({
		feedback: note,
		frozenApprovedHours: 3,
		result,
		reviewerEmail: "reviewer@example.com",
		submissionId: handIn.id,
	})
	await setPhase(phase, note)
}

async function rowIs(status: string, note = ""): Promise<void> {
	rows.set("rec1", { [NOTE]: note, [STATUS]: status })
	await db.orm.public.AuditLog.create({
		action: AuditAction.AIRTABLE_SYNC_SUCCESS,
		metadata: { phase: Phase.DESIGN, recordId: "rec1" },
		targetId: id,
		targetType: "ThemeProject",
	})
}

const { approved, changesRequested, pending, t1Approved } = YSWS_REVIEW_STATUS
const mirrorReturn = (note: string) =>
	mirrorReviewDecision(id, Phase.DESIGN, changesRequested, note, "reviewer@example.com", null, null)

describe.skipIf(!scratch)("replaying a decision Airtable missed", () => {
	beforeEach(async () => {
		process.env.AIRTABLE_API_KEY = "test"
		process.env.AIRTABLE_BASE_ID = "appTest"
		globalThis.fetch = airtable
		rows = new Map()
		statuses = []
		mode = "up"
		duringRead = null
		await db.orm.public.ThemeProject.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.AuditLog.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.User.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.User.create({ email: "maker@example.com", emailVerified: true, id: userId })
		await db.orm.public.ThemeProject.create({ id, theme: Theme.WARMUP, title: "Lamp", userId })
		await getProgramSettings()
		await db.orm.public.ProgramSettings.where(row => row.id.isNotNull()).updateAll({ airtableSyncEnabled: true })
	})

	afterAll(() => {
		globalThis.fetch = realFetch
		for (const [key, value] of Object.entries(realKeys))
			if (value === undefined) delete process.env[key]
			else process.env[key] = value
	})

	test("a return missed during an outage is sent once, with its note", async () => {
		await rowIs(pending)
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "down"
		await mirrorReturn("Add a schematic")
		expect(await replayOutstandingDecisions()).toMatchObject({ failed: 1, replayed: 0 })
		expect((await findOutstandingDecisions())[0]).toMatchObject({ refusals: 0, stuck: false })

		mode = "up"
		expect(await replayOutstandingDecisions()).toMatchObject({ replayed: 1 })
		expect(rows.get("rec1")).toMatchObject({ [NOTE]: "Add a schematic", [STATUS]: changesRequested })
		expect(await replayOutstandingDecisions()).toEqual({ failed: 0, replayed: 0, settled: 0, stuck: 0 })
		expect(statuses).toEqual([changesRequested])
	})

	test("a decision on a hand-in with no row gets one row and one change of status", async () => {
		await decide(ReviewResult.REJECTED, PhaseStatus.rejected, "Not a lamp")
		await mirrorReviewDecision(id, Phase.DESIGN, YSWS_REVIEW_STATUS.rejected, "Not a lamp", null, null, null)
		expect(await replayOutstandingDecisions()).toMatchObject({ replayed: 1 })
		expect(statuses).toEqual([pending, YSWS_REVIEW_STATUS.rejected])
		expect(rows.size).toBe(1)
	})

	test("a decision that did land is settled without another write", async () => {
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		await rowIs(pending)
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		mode = "up"
		rows.set("rec1", { [NOTE]: "Add a schematic\n", [STATUS]: changesRequested })
		expect(await replayOutstandingDecisions()).toMatchObject({ settled: 1 })
		expect(statuses).toEqual([])
		expect(await findOutstandingDecisions()).toEqual([])
	})

	test("a decision since reversed is not sent", async () => {
		await rowIs(pending)
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		await setPhase(PhaseStatus.in_review, null)
		await db.orm.public.PhaseSubmission.where({ themeProjectId: id }).updateAll({
			resolvedAt: null,
			resolvedResult: null,
		})
		mode = "up"
		expect(await replayOutstandingDecisions()).toMatchObject({ settled: 1 })
		expect(statuses).toEqual([])
	})

	test("a decision reversed while it is being replayed is not sent", async () => {
		await rowIs(pending)
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		mode = "up"
		duringRead = () => setPhase(PhaseStatus.rejected, "Not a lamp")
		expect(await replayOutstandingDecisions()).toEqual({ failed: 0, replayed: 0, settled: 0, stuck: 0 })
		expect(statuses).toEqual([])
		expect(await findOutstandingDecisions()).toMatchObject([{ refusals: 0, stuck: false }])
	})

	test("an approval held for T2 never reads as approved", async () => {
		await rowIs(pending)
		await decide(ReviewResult.APPROVED, PhaseStatus.in_review, "Lovely")
		mode = "refusing"
		await markHeldApproval(id, Phase.DESIGN)
		mode = "up"
		expect(await replayOutstandingDecisions()).toMatchObject({ replayed: 1 })
		expect(statuses).toEqual([t1Approved])
		expect(rows.get("rec1")?.[NOTE]).toBe("")

		// Applied at T2 but not sent yet: T2 finishes that itself.
		mode = "refusing"
		await markHeldApproval(id, Phase.DESIGN)
		await setPhase(PhaseStatus.approved, "Lovely")
		mode = "up"
		expect(await replayOutstandingDecisions()).toMatchObject({ replayed: 0, settled: 1 })
		expect(statuses).not.toContain(approved)
	})

	test("a row showing the same status with another note is left for a person", async () => {
		await rowIs(changesRequested, "An older note")
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		mode = "up"
		expect(await replayOutstandingDecisions()).toMatchObject({ stuck: 1 })
		expect(await replayOutstandingDecisions()).toEqual({ failed: 0, replayed: 0, settled: 0, stuck: 0 })
		expect((await findOutstandingDecisions())[0]?.stuck).toBe(true)

		expect(await replayDecisionByHand(id, Phase.DESIGN)).toMatchObject({ verdict: "replayed" })
		expect(rows.get("rec1")?.[NOTE]).toBe("Add a schematic")
		expect(await findOutstandingDecisions()).toEqual([])
	})

	test("a row Airtable keeps refusing is given up on but still listed", async () => {
		await rowIs(pending)
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		for (let run = 0; run < 24; run++) expect(await replayOutstandingDecisions()).toMatchObject({ failed: 1 })
		expect(await replayOutstandingDecisions()).toEqual({ failed: 0, replayed: 0, settled: 0, stuck: 0 })
		expect(await findOutstandingDecisions()).toMatchObject([{ refusals: 24, stuck: true }])
	}, 120_000)

	test("an old decision is not emailed without being asked for", async () => {
		await rowIs(pending)
		await decide(ReviewResult.RETURNED, PhaseStatus.update_requested, "Add a schematic")
		mode = "refusing"
		await mirrorReturn("Add a schematic")
		mode = "up"
		expect(await replayOutstandingDecisions(new Date(Date.now() + 8 * 86_400_000))).toMatchObject({ stuck: 1 })
		expect(statuses).toEqual([])
	})
})
