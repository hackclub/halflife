import { describe, expect, mock, test } from "bun:test"
import { Phase, PhaseStatus } from "@/lib/enums"
import { SUBMISSION_LIMIT_MESSAGE } from "@/lib/resubmissions"

void mock.module("@/lib/prisma8", () => ({ default: {} }))

const { deleteBlockReason } = await import("@/lib/project-delete")

type Client = NonNullable<Parameters<typeof deleteBlockReason>[1]>

/**
 * `deleteBlockReason` against a stand-in client: each count the rule reads is a fixed answer, so each case is one of the rule's own lines.
 */

interface Stand {
	cards: number
	disputes: number
	ledger: { total: number | null }[]
	submissions: { createdAt: string; id: string; phase: Phase }[]
	topUps: number
}

const counted = (count: number): unknown => ({
	aggregate: () => Promise.resolve({ count }),
	where: () => counted(count),
})

const grouped = (rows: unknown[]): unknown => ({
	aggregate: () => Promise.resolve(rows),
	groupBy: () => grouped(rows),
	where: () => grouped(rows),
})

const listed = (rows: unknown[]): unknown => ({
	all: () => Promise.resolve(rows),
	select: () => listed(rows),
	where: () => listed(rows),
})

function client(stand: Partial<Stand>): Client {
	const s: Stand = { cards: 0, disputes: 0, ledger: [], submissions: [], topUps: 0, ...stand }
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stand-in implements only the counts deleteBlockReason reads
	return {
		orm: {
			public: {
				HcbGrantCard: counted(s.cards),
				HcbGrantTopUp: counted(s.topUps),
				LedgerEntry: grouped(s.ledger),
				PhaseSubmission: listed(s.submissions),
				ReviewDispute: counted(s.disputes),
			},
		},
	} as unknown as Client
}

/** Hand-ins made after the policy began counting, so each one spends a submission. */
const submitted = (count: number, phase: Phase = Phase.DESIGN): Stand["submissions"] =>
	Array.from({ length: count }, (_, i) => ({ createdAt: "2026-11-01 00:00:00", id: `sub-${i}`, phase }))

const draft = { buildStatus: PhaseStatus.draft, designStatus: PhaseStatus.draft, grantEmittedAt: null, id: "project-1" }

describe("deleteBlockReason", () => {
	test("an open project with nothing earned can be deleted", async () => {
		expect(await deleteBlockReason(draft, client({}))).toBeNull()
	})

	test("a rejected project can be wiped while its phase has submissions left", async () => {
		const rejected = { ...draft, designStatus: PhaseStatus.rejected }
		expect(await deleteBlockReason(rejected, client({ submissions: submitted(1) }))).toBeNull()
	})

	test("a rejected build can be wiped too", async () => {
		const rejected = { ...draft, buildStatus: PhaseStatus.rejected }
		expect(await deleteBlockReason(rejected, client({ submissions: submitted(2, Phase.BUILD) }))).toBeNull()
	})

	test("a rejected project whose phase has spent its three is refused, with the ticket route", async () => {
		const rejected = { ...draft, designStatus: PhaseStatus.rejected }
		expect(await deleteBlockReason(rejected, client({ submissions: submitted(3) }))).toBe(SUBMISSION_LIMIT_MESSAGE)
	})

	test("an open project whose phase has spent its three is refused", async () => {
		expect(await deleteBlockReason(draft, client({ submissions: submitted(3) }))).toBe(
			"This project has used all its submissions for a phase, so it can't be deleted",
		)
	})

	test("a rejected project with an approved phase is still held", async () => {
		const project = { ...draft, buildStatus: PhaseStatus.rejected, designStatus: PhaseStatus.approved }
		expect(await deleteBlockReason(project, client({ submissions: submitted(1) }))).toBe(
			"An approved project can't be deleted",
		)
	})

	test("a rejected project that earned coins is still held", async () => {
		const rejected = { ...draft, designStatus: PhaseStatus.rejected }
		expect(await deleteBlockReason(rejected, client({ ledger: [{ total: 10 }], submissions: submitted(1) }))).toBe(
			"This project has earned coins or funding, so it can't be deleted",
		)
	})

	test("a phase in review is still held", async () => {
		const project = { ...draft, designStatus: PhaseStatus.in_review }
		expect(await deleteBlockReason(project, client({ submissions: submitted(1) }))).toBe(
			"A phase is in review, so unsubmit before deleting",
		)
	})
})
