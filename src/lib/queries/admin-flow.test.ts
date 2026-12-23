import { beforeEach, describe, expect, mock, test } from "bun:test"

const tables: { [_: string]: unknown[] } = {}

/** A query on one table: every filter returns itself, and the reads answer with the rows the test set. */
function query(table: string): object {
	const chain: object = new Proxy(
		{},
		{
			get: (_target, method) =>
				method === "all" || method === "aggregate" ? () => Promise.resolve(tables[table] ?? []) : () => chain,
		},
	)
	return chain
}

void mock.module("@/lib/prisma8", () => ({
	default: { orm: { public: new Proxy({}, { get: (_target, table) => query(String(table)) }) } },
	isUniqueViolation: () => false,
}))

const { getUserFlowSankey } = await import("@/lib/queries/admin-flow")

const user = (id: string) => ({
	firstChecksPassedAt: null,
	firstProjectAt: null,
	hardwareExperience: null,
	id,
	onboardingCompletedAt: null,
	onboardingStep: 0,
	participantGoal: null,
})
const handIn = (userId: string, createdAt: string, resolvedResult: string | null) => ({
	createdAt: `${createdAt} 00:00:00.000`,
	resolvedResult,
	themeProject: { userId },
})
const boxes = async () => new Map((await getUserFlowSankey()).diagram.nodes.map(node => [node.id, node.value] as const))

beforeEach(() => {
	for (const table of Object.keys(tables)) delete tables[table]
})

describe("the outcome column", () => {
	test("draws everyone who never handed in", async () => {
		tables.User = [user("a"), user("b"), user("c")]
		tables.PhaseSubmission = [handIn("a", "2026-12-01", "APPROVED")]
		const drawn = await boxes()
		expect(drawn.get("approved")).toBe(1)
		expect(drawn.get("notSubmitted")).toBe(2)
	})

	test("names the newest hand-in, so a resubmission reads as awaiting review", async () => {
		tables.User = [user("a")]
		tables.PhaseSubmission = [handIn("a", "2026-12-01", "RETURNED"), handIn("a", "2026-12-05", null)]
		const drawn = await boxes()
		expect(drawn.get("awaiting")).toBe(1)
		expect(drawn.has("returned")).toBe(false)
	})
})
