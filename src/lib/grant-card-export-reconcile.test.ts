import { describe, expect, test } from "bun:test"
import { HcbGrantCardStatus } from "@/lib/enums"
import {
	applyReviewedDecisions,
	cardRecordForExportRow,
	type ExportRowForReconcile,
	isHalfLifePurpose,
	reconcileExportRows,
} from "@/lib/grant-card-export-reconcile"
import type { HcbCardGrantSummary } from "@/lib/hcb"

const row = (id: string, overrides: Partial<ExportRowForReconcile> = {}): ExportRowForReconcile => ({
	amountCents: 3050,
	email: "maker@example.com",
	id,
	title: "Robot arm",
	...overrides,
})

function grant(overrides: Partial<HcbCardGrantSummary> = {}): HcbCardGrantSummary {
	return {
		allowedMerchants: [],
		amountCents: 3050,
		cardId: null,
		createdAt: "2026-10-29T12:00:05.000Z",
		email: "maker@example.com",
		id: "cdg_1",
		merchantLock: [],
		oneTimeUse: null,
		ownerId: null,
		purpose: "Half Life parts – Robot arm",
		status: "active",
		...overrides,
	}
}

const none = new Set<string>()

describe("reconcileExportRows", () => {
	test("a row is landed when HCB holds a grant for its maker and amount", () => {
		expect(reconcileExportRows([row("r1")], [grant()], none).verdicts.map(v => v.kind)).toEqual(["landed"])
	})

	test("maker emails match regardless of case and surrounding space", () => {
		const result = reconcileExportRows([row("r1", { email: " Maker@Example.com " })], [grant()], none)
		expect(result.verdicts[0]?.kind).toBe("landed")
	})

	test("a row is missing when no grant has its maker and amount", () => {
		expect(reconcileExportRows([row("r1")], [], none).verdicts[0]?.kind).toBe("missing")
		expect(reconcileExportRows([row("r1")], [grant({ amountCents: 2000 })], none).verdicts[0]?.kind).toBe("missing")
		expect(reconcileExportRows([row("r1")], [grant({ email: "other@example.com" })], none).verdicts[0]?.kind).toBe(
			"missing",
		)
	})

	test("a canceled grant pays nothing, and alone it does not block a missing verdict", () => {
		const [verdict] = reconcileExportRows([row("r1")], [grant({ status: "canceled" })], none).verdicts
		expect(verdict?.kind).toBe("missing")
		expect(verdict?.reason).toContain("only a cancelled card grant")
	})

	test("a canceled grant HCB returned the balance of is a payment, so the row is not superseded and reissued", () => {
		const result = reconcileExportRows(
			[row("r1")],
			[grant({ id: "cdg_returned", status: "canceled" })],
			none,
			new Set(["returned"]),
		)
		expect(result.verdicts[0]?.kind).toBe("landed")
		expect(result.verdicts[0]?.grantId).toBe("cdg_returned")
	})

	test("two projects with the same maker and amount each take the grant that names them, whatever order HCB lists them in", () => {
		const lamp = grant({ id: "cdg_lamp", purpose: "Half Life parts – Lamp" })
		const robot = grant({ id: "cdg_robot" })
		const rows = [row("lamp", { title: "Lamp" }), row("robot")]
		for (const listed of [
			[robot, lamp],
			[lamp, robot],
		])
			expect(reconcileExportRows(rows, listed, none).verdicts.map(v => [v.rowId, v.grantId])).toEqual([
				["lamp", "cdg_lamp"],
				["robot", "cdg_robot"],
			])
	})

	test("a project renamed since its card was issued takes the one grant left over", () => {
		const result = reconcileExportRows(
			[row("lamp", { title: "Lamp" }), row("renamed", { title: "Robot leg" })],
			[grant({ id: "cdg_robot" }), grant({ id: "cdg_lamp", purpose: "Half Life parts – Lamp" })],
			none,
		)
		expect(result.verdicts.find(v => v.rowId === "renamed")?.grantId).toBe("cdg_robot")
	})

	test("grants that do not say which project they paid are ambiguous, not guessed", () => {
		const bare = [
			grant({ id: "cdg_a", purpose: "Half Life parts" }),
			grant({ id: "cdg_b", purpose: "Half Life parts" }),
		]
		const result = reconcileExportRows([row("lamp", { title: "Lamp" }), row("robot")], bare, none)
		expect(result.verdicts.map(v => v.kind)).toEqual(["ambiguous", "ambiguous"])
		const sameTitle = reconcileExportRows([row("r1"), row("r2")], [grant(), grant({ id: "cdg_2" })], none)
		expect(sameTitle.verdicts.map(v => v.kind)).toEqual(["ambiguous", "ambiguous"])
	})

	test("a second grant for one project is not handed to the maker's other project", () => {
		const result = reconcileExportRows(
			[row("lamp", { title: "Lamp" }), row("robot")],
			[grant({ id: "cdg_a" }), grant({ id: "cdg_b" })],
			none,
		)
		expect(result.verdicts.find(v => v.rowId === "robot")?.kind).toBe("landed")
		expect(result.verdicts.find(v => v.rowId === "lamp")?.kind).toBe("ambiguous")
		expect(result.surplus).toEqual([])
	})

	test("a returned grant with another purpose still blocks a missing verdict", () => {
		const result = reconcileExportRows(
			[row("r1")],
			[grant({ id: "cdg_returned", purpose: "Bike repair", status: "canceled" })],
			none,
			new Set(["returned"]),
		)
		expect(result.verdicts[0]?.kind).toBe("ambiguous")
	})

	test("a grant reissued after an admin cancelled the first is the payment", () => {
		const result = reconcileExportRows(
			[row("r1")],
			[grant({ id: "cdg_old", status: "canceled" }), grant({ id: "cdg_new" })],
			none,
		)
		expect(result.verdicts[0]?.kind).toBe("landed")
	})

	test("a grant Half Life already tracks through the API cannot be the CSV's payment, and blocks a missing verdict", () => {
		expect(reconcileExportRows([row("r1")], [grant({ id: "cdg_api" })], new Set(["api"])).verdicts[0]?.kind).toBe(
			"ambiguous",
		)
	})

	test("a grant with another purpose is not one of ours, but it is not proof of no grant either", () => {
		expect(reconcileExportRows([row("r1")], [grant({ purpose: "Bike repair" })], none).verdicts[0]?.kind).toBe(
			"ambiguous",
		)
	})

	test("a converted or returned grant still counts as paid", () => {
		const statuses = ["Converted to reimbursement", "Returned"]
		for (const status of statuses)
			expect(reconcileExportRows([row("r1")], [grant({ status })], none).verdicts[0]?.kind).toBe("landed")
	})

	test("the bare purpose counts as a Half Life purpose", () => {
		expect(reconcileExportRows([row("r1")], [grant({ purpose: "Half Life parts" })], none).verdicts[0]?.kind).toBe(
			"landed",
		)
		expect(isHalfLifePurpose("Half Life partsX")).toBe(false)
	})

	test("a grant whose amount moved after issue still pays the row when offered its issued amount", () => {
		// A withdrawal leaves HCB's figure ($24.96) below what the CSV row was written for ($27.56), so the row is
		// offered the amount the grant was first given as well.
		const current = grant({ amountCents: 2496, id: "cdg_moved" })
		const issued = grant({ amountCents: 2756, id: "cdg_moved" })
		const result = reconcileExportRows([row("r1", { amountCents: 2756 })], [current, issued], none)
		expect(result.verdicts[0]?.kind).toBe("landed")
		expect(result.verdicts[0]?.grantId).toBe("cdg_moved")
	})

	test("the same grant offered twice at one amount pays one row and is not surplus", () => {
		const same = grant({ id: "cdg_same" })
		const result = reconcileExportRows([row("r1")], [same, { ...same }], none)
		expect(result.verdicts[0]?.kind).toBe("landed")
		expect(result.surplus).toEqual([])
	})

	test("fewer grants than rows is ambiguous for the whole group", () => {
		const result = reconcileExportRows([row("r1"), row("r2")], [grant()], none)
		expect(result.verdicts.map(v => v.kind)).toEqual(["ambiguous", "ambiguous"])
	})

	test("as many grants as rows lands every row, and extra grants are surplus", () => {
		const landed = reconcileExportRows([row("r1")], [grant(), grant({ id: "cdg_2" })], none)
		expect(landed.verdicts.map(v => v.kind)).toEqual(["landed"])
		expect(landed.surplus.map(g => g.id)).toEqual(["cdg_2"])
	})

	test("a grant with no readable purpose on the same amount blocks a missing verdict", () => {
		const result = reconcileExportRows([row("r1")], [grant({ email: null, id: "cdg_hidden", purpose: null })], none)
		expect(result.verdicts[0]?.kind).toBe("ambiguous")
	})

	test("a hidden owner on a different amount does not touch this group", () => {
		const result = reconcileExportRows([row("r1")], [grant({ amountCents: 9999, email: null })], none)
		expect(result.verdicts[0]?.kind).toBe("missing")
	})

	test("each maker and amount is judged on its own", () => {
		const result = reconcileExportRows([row("r1"), row("r2", { email: "second@example.com" })], [grant()], none)
		expect(result.verdicts.find(v => v.rowId === "r1")?.kind).toBe("landed")
		expect(result.verdicts.find(v => v.rowId === "r2")?.kind).toBe("missing")
	})
})

describe("applyReviewedDecisions", () => {
	const missing = [
		{ grantId: null, kind: "missing" as const, reason: "no grant", rowId: "a" },
		{ grantId: null, kind: "missing" as const, reason: "no grant", rowId: "b" },
		{ grantId: null, kind: "ambiguous" as const, reason: "unclear", rowId: "c" },
	]

	test("a confirmed-paid row becomes landed, whatever the matcher said", () => {
		const result = applyReviewedDecisions(missing, { confirmedPaid: new Set(["a", "c"]), supersede: new Set() })
		expect(result.find(v => v.rowId === "a")?.kind).toBe("landed")
		expect(result.find(v => v.rowId === "c")?.kind).toBe("landed")
	})

	test("a missing row not on the supersede list stays missing, but says it was left live", () => {
		const result = applyReviewedDecisions(missing, { confirmedPaid: new Set(), supersede: new Set(["a"]) })
		expect(result.find(v => v.rowId === "a")?.kind).toBe("missing")
		expect(result.find(v => v.rowId === "b")?.reason).toContain("left live")
	})

	test("an ambiguous row is never changed by the supersede list", () => {
		const result = applyReviewedDecisions(missing, { confirmedPaid: new Set(), supersede: new Set(["c"]) })
		expect(result.find(v => v.rowId === "c")?.kind).toBe("ambiguous")
	})
})

describe("reconcileExportRows with prefixed and bare grant ids", () => {
	test("a claimed grant is recognised whether HCB's id has the cdg_ prefix or not", () => {
		const result = reconcileExportRows([row("r1")], [grant({ id: "cdg_api" })], new Set(["api"]))
		expect(result.verdicts[0]?.kind).toBe("ambiguous")
	})
})

describe("reconcileExportRows with a buffered grant offered twice", () => {
	test("one grant can confirm one row, not both of its amount forms", () => {
		// The caller offers a grant whose amount was topped up both at its full and its net amount, so two rows for
		// the same maker could each match the same grant through a different amount.
		const same = grant({ id: "cdg_buf" })
		const net = grant({ amountCents: 2550, id: "cdg_buf" })
		const result = reconcileExportRows(
			[row("full", { amountCents: 3050 }), row("net", { amountCents: 2550 })],
			[same, net],
			none,
		)
		expect(result.verdicts.map(verdict => verdict.kind).toSorted()).toEqual(["ambiguous", "landed"])
	})
})

describe("cardRecordForExportRow", () => {
	const project = { grantUsd: 30, userId: "user_1" }
	const source = { amountCents: 2756, email: "maker@example.com", themeProjectId: "project_1" }

	test("a grant HCB still holds is an issued card, carrying the grant's own purpose and time", () => {
		const record = cardRecordForExportRow({
			grant: { createdAt: "2026-11-10T16:29:00.000Z", id: "cdg_live", purpose: "Half Life parts", status: "active" },
			project,
			returned: null,
			row: source,
		})
		expect(record.status).toBe(HcbGrantCardStatus.ISSUED)
		expect(record.returnedAt).toBeNull()
		expect(record.spentCents).toBeNull()
		expect(record.hcbCardGrantId).toBe("cdg_live")
		expect(record.hcbStatus).toBe("active")
		expect(record.issuedAt).toBe("2026-11-10 16:29:00.000")
		expect(record.grantUsdCents).toBe(3000)
		expect(record.amountCents).toBe(2756)
		expect(record.error).toBeNull()
	})

	test("a grant whose balance went back is a returned card, with its return recorded", () => {
		const record = cardRecordForExportRow({
			grant: { createdAt: "2026-11-10T16:29:00.000Z", id: "cdg_back", purpose: null, status: "canceled" },
			project,
			returned: { hcbStatus: "canceled by maker", returnedAt: "2026-11-25T10:00:00.000Z", spentCents: 1731 },
			row: source,
		})
		expect(record.status).toBe(HcbGrantCardStatus.RETURNED)
		expect(record.returnedAt).toBe("2026-11-25 10:00:00.000")
		expect(record.spentCents).toBe(1731)
		expect(record.hcbStatus).toBe("canceled by maker")
		expect(record.error).toContain("went back to HCB")
	})
})
