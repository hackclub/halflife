import { describe, expect, test } from "bun:test"
import type { GrantDisbursement } from "@/lib/hcb"
import { bufferTopUpKey, legacyProjectKeys, matchLegacyProject, selectBufferTopUps } from "@/lib/hcb-buffer-topups"
import {
	EMPTY_CANCEL_STATUS,
	fundsReturn,
	grantedCentsFromDisbursements,
	grantReturn,
	grantReturnedAt,
	HCB_SYSTEM_USER_ID,
	issuedGrantCents,
	MAKER_RETURN_STATUS,
	memoKind,
	moneyBackCents,
	refundSweptCents,
	returnedBy,
	returnedById,
	returnedByMaker,
	returnHcbStatus,
	spentFromReturn,
} from "@/lib/hcb-disbursements"
import { bareGrantId } from "@/lib/hcb-grant-url"

const disbursement = (overrides: Partial<GrantDisbursement> = {}): GrantDisbursement => ({
	amountCents: 200,
	createdAt: "2026-11-14T19:11:39.123Z",
	memo: "Topup of grant to Polo",
	senderEmail: null,
	senderId: null,
	transactionId: "txn_1",
	...overrides,
})

// The organisation's team, as the rule reads it. Printing Legion is on it, as it is on the real one.
const team = new Set(["usr_team", "usr_RKt626g"])

describe("grantReturn", () => {
	test("an expired grant's return is found, but is not a hand-back", () => {
		const found = grantReturn([
			disbursement({ createdAt: "2026-12-01T00:00:00.000Z", memo: "Returning expired grant to Ellie" }),
		])
		expect(found?.expired).toBe(true)
		expect(grantReturnedAt([disbursement({ memo: "Returning expired grant to Ellie" })])).toBeNull()
	})

	test("a hand-back wins over an expiry on the same grant", () => {
		const found = grantReturn([
			disbursement({ createdAt: "2026-12-01T00:00:00.000Z", memo: "Returning expired grant to Ellie" }),
			disbursement({ createdAt: "2026-11-19T10:00:00.000Z", memo: "Returning canceled grant to Ellie" }),
		])
		expect(found?.expired).toBe(false)
		expect(found?.disbursement.createdAt).toBe("2026-11-19T10:00:00.000Z")
	})
})

describe("returnedBy", () => {
	test("the grant's own email is the maker", () => {
		expect(returnedBy("Maker@Example.com", "maker@example.com")).toBe("maker")
	})

	test("another sender is other, and no sender is unknown", () => {
		expect(returnedBy("hcb-system@example.com", "maker@example.com")).toBe("other")
		expect(returnedBy(null, "maker@example.com")).toBe("unknown")
	})
})

describe("buffer top-ups", () => {
	test("the card grant id prefix is ignored, so both spellings of one grant match", () => {
		expect(bareGrantId("cdg_DZIKLV")).toBe("DZIKLV")
		expect(bareGrantId("DZIKLV")).toBe("DZIKLV")
	})

	test("a disbursement is identified by its grant, time, amount and memo", () => {
		expect(bufferTopUpKey("cdg_DZIKLV", disbursement())).toBe(
			"DZIKLV|2026-11-14T19:11:39.123Z|200|Topup of grant to Polo",
		)
		// With no time and no transaction id, the position keeps two otherwise identical rows apart.
		expect(bufferTopUpKey("cdg_DZIKLV", disbursement({ createdAt: null, memo: null, transactionId: null }), 0)).toBe(
			"DZIKLV||200||0",
		)
		expect(bufferTopUpKey("cdg_DZIKLV", disbursement({ createdAt: null, memo: null, transactionId: null }), 1)).toBe(
			"DZIKLV||200||1",
		)
		// A transaction id distinguishes the row even without a time.
		expect(bufferTopUpKey("cdg_DZIKLV", disbursement({ createdAt: null, memo: null }))).toBe("DZIKLV||200||txn_1")
	})

	test("a manual top-up on the grant is a buffer top-up", () => {
		expect(selectBufferTopUps([disbursement()], [], "cdg_DZIKLV")).toHaveLength(1)
	})

	test("the original grant, returns and withdrawals are not buffer top-ups", () => {
		const rows = [
			disbursement({ amountCents: 9937, memo: "Grant to Polo" }),
			disbursement({ amountCents: -467, memo: "Returning canceled grant to James" }),
			disbursement({ amountCents: 2711, memo: "Return of funds from grant to zoeygandhi" }),
			disbursement({ amountCents: -10, memo: "Topup of grant to Polo" }),
		]
		expect(selectBufferTopUps(rows, [], "cdg_1")).toHaveLength(0)
	})

	test("a top-up Half Life sent is a payment, not a buffer top-up", () => {
		const sent = [{ amountCents: 200, grantHashid: "DZIKLV" }]
		expect(selectBufferTopUps([disbursement()], sent, "cdg_DZIKLV")).toHaveLength(0)
	})

	test("a site top-up of a different amount on the same grant is still a buffer top-up", () => {
		const sent = [{ amountCents: 500, grantHashid: "DZIKLV" }]
		expect(selectBufferTopUps([disbursement()], sent, "cdg_DZIKLV")).toHaveLength(1)
	})

	test("a payment explains one disbursement, not every disbursement of that amount", () => {
		const sent = [{ amountCents: 200, grantHashid: "DZIKLV", transactionId: "txn_1" }]
		const rows = [disbursement(), disbursement({ transactionId: "txn_2" })]
		expect(selectBufferTopUps(rows, sent, "cdg_DZIKLV")).toHaveLength(1)
	})

	test("a transaction id pairs exactly, even when another payment has the same amount", () => {
		const sent = [
			{ amountCents: 200, grantHashid: "DZIKLV", transactionId: "txn_9" },
			{ amountCents: 200, grantHashid: "DZIKLV", transactionId: "txn_1" },
		]
		expect(selectBufferTopUps([disbursement()], sent, "cdg_DZIKLV")).toHaveLength(0)
	})
})

describe("grantReturnedAt", () => {
	test("the balance going back to the organisation is a return", () => {
		const rows = [
			disbursement({ amountCents: 6432, memo: "Grant to Ellie" }),
			// HCB's API gives the amount unsigned; the memo carries the direction.
			disbursement({
				amountCents: 6432,
				createdAt: "2026-11-19T10:00:00.000Z",
				memo: "Returning canceled grant to Ellie",
			}),
		]
		expect(grantReturnedAt(rows)).toBe("2026-11-19T10:00:00.000Z")
	})

	test("a grant that was not returned has no return time", () => {
		const rows = [
			disbursement({ amountCents: 6432, memo: "Grant to Ellie" }),
			disbursement({ amountCents: 200, memo: "Topup of grant to Ellie" }),
			disbursement({ amountCents: -5, memo: "Purchase at Adafruit" }),
		]
		expect(grantReturnedAt(rows)).toBeNull()
	})

	test("a return without a time is not treated as a return", () => {
		expect(
			grantReturnedAt([
				disbursement({ amountCents: 6432, createdAt: null, memo: "Returning canceled grant to Ellie" }),
			]),
		).toBeNull()
	})
})

describe("memoKind", () => {
	test("drops the name after to or from, and keeps the kind", () => {
		expect(memoKind("Grant to Ellie")).toBe("Grant")
		expect(memoKind("Returning canceled grant to Max Lin")).toBe("Returning canceled grant")
		expect(memoKind("Withdrawal from grant to Polo")).toBe("Withdrawal")
		expect(memoKind("AliExpress")).toBe("AliExpress")
		expect(memoKind(null)).toBe("no memo")
	})
})

describe("fundsReturn", () => {
	test("a balance returned under HCB's funds memo is found, and a hand-back is not one", () => {
		expect(
			fundsReturn([disbursement({ amountCents: 2711, memo: "Return of funds from grant to Zoe" })])?.amountCents,
		).toBe(2711)
		expect(fundsReturn([disbursement({ memo: "Returning canceled grant to Zoe" })])).toBeNull()
	})

	test("the same memo on an already-cancelled grant is found as well", () => {
		expect(
			fundsReturn([disbursement({ amountCents: 1972, memo: "Return of funds from canceled grant to Zoe" })])
				?.amountCents,
		).toBe(1972)
	})
})

describe("moneyBackCents", () => {
	test("an admin withdrawal and a hand-back are both money back, so neither counts as spent", () => {
		// $97.24 granted plus a $5.76 top-up, a $19.72 withdrawal taken back by a team member, and $0.48 handed back by the maker: $82.80 was spent.
		const rows = [
			disbursement({ amountCents: 9724, memo: "Grant to Chronos" }),
			disbursement({ amountCents: 576, memo: "Topup of grant to Chronos" }),
			disbursement({
				amountCents: -1972,
				memo: "Withdrawal from grant to Chronos",
				senderId: "usr_team",
			}),
			disbursement({ amountCents: 48, memo: "Returning canceled grant to Chronos" }),
		]
		expect(moneyBackCents(rows, team)).toBe(2020)
		expect(spentFromReturn(10_300, moneyBackCents(rows, team))).toBe(8280)
	})

	test("a withdrawal a fulfilment payee requested is spend, even though the payee is on the team", () => {
		// The Hexa Core grant: $20.00 granted, $15.49 paid to Printing Legion through fulfilment, $4.51 handed back: $15.49 was spent.
		const rows = [
			disbursement({ amountCents: 2000, memo: "Grant to Kevin" }),
			disbursement({
				amountCents: -1549,
				memo: "Withdrawal from grant to Kevin",
				senderId: "usr_RKt626g",
			}),
			disbursement({ amountCents: -451, memo: "Returning canceled grant to Kevin" }),
		]
		expect(moneyBackCents(rows, team)).toBe(451)
		expect(spentFromReturn(2000, moneyBackCents(rows, team))).toBe(1549)
	})

	test("a withdrawal from someone off the team, or with no requester, is spend", () => {
		const rows = [
			disbursement({ amountCents: -1549, memo: "Withdrawal from grant to Kevin", senderId: "usr_other" }),
			disbursement({ amountCents: -1000, memo: "Withdrawal from grant to Kevin" }),
		]
		expect(moneyBackCents(rows, team)).toBe(0)
	})

	test("a balance that came back in two disbursements is summed, by magnitude either way HCB signs it", () => {
		const rows = [
			disbursement({ amountCents: -100, memo: "Returning canceled grant to Zoe" }),
			disbursement({ amountCents: 250, memo: "Return of funds from canceled grant to Zoe" }),
			disbursement({ amountCents: 3210, memo: "Return of funds from grant to Zoe" }),
		]
		expect(moneyBackCents(rows, team)).toBe(3560)
	})
})

describe("returnedById", () => {
	test("the grant's own maker id is the maker, another id is other, and no sender id is unknown", () => {
		expect(returnedById("user_1", "user_1")).toBe("maker")
		expect(returnedById("user_2", "user_1")).toBe("other")
		expect(returnedById(null, "user_1")).toBe("unknown")
		expect(returnedById("user_1", null)).toBe("unknown")
	})
})

describe("returnedByMaker", () => {
	test("only the maker's own account counts as the maker. HCB's system account, which also sends conversions and card burns, does not", () => {
		expect(returnedByMaker("user_1", "user_1")).toBe(true)
		expect(returnedByMaker(HCB_SYSTEM_USER_ID, "user_1")).toBe(false)
		expect(returnedByMaker("user_2", "user_1")).toBe(false)
		expect(returnedByMaker(null, "user_1")).toBe(false)
	})
})

describe("matchLegacyProject", () => {
	const projects = [
		{ amountsCents: [5413], email: "maker@example.com", themeProjectId: "project-a" },
		{ amountsCents: [2927, 1000], email: "maker@example.com", themeProjectId: "project-b" },
		{ amountsCents: [3000], email: "other@example.com", themeProjectId: "project-c" },
	]

	test("a grant matches the one project with its owner's email and an export amount equal to its original amount", () => {
		expect(matchLegacyProject({ email: "Maker@Example.com", originalCents: 2927 }, projects)).toBe("project-b")
	})

	test("a grant whose amount matches no export, or whose email does not, matches nothing", () => {
		expect(matchLegacyProject({ email: "maker@example.com", originalCents: 1234 }, projects)).toBeNull()
		expect(matchLegacyProject({ email: "nobody@example.com", originalCents: 2927 }, projects)).toBeNull()
		expect(matchLegacyProject({ email: null, originalCents: 2927 }, projects)).toBeNull()
	})

	test("two projects that fit are a guess, so neither is matched", () => {
		const twins = [...projects, { amountsCents: [2927], email: "maker@example.com", themeProjectId: "project-d" }]
		expect(matchLegacyProject({ email: "maker@example.com", originalCents: 2927 }, twins)).toBeNull()
	})
})

describe("legacyProjectKeys", () => {
	test("a project keeps every amount its export rows were written for, live or superseded, and a project with a card row is left out", () => {
		const rows = [
			{ amountCents: 2711, email: "a@example.com", themeProjectId: "reissued" },
			{ amountCents: 2712, email: "a@example.com", themeProjectId: "reissued" },
			{ amountCents: 2927, email: "b@example.com", themeProjectId: "tracked" },
		]
		const keys = legacyProjectKeys(rows, new Set(["tracked"]))
		expect(keys).toEqual([{ amountsCents: [2711, 2712], email: "a@example.com", themeProjectId: "reissued" }])
	})

	test("a project whose rows name two owners is left out, because the owner cannot be checked", () => {
		const rows = [
			{ amountCents: 2711, email: "a@example.com", themeProjectId: "mixed" },
			{ amountCents: 2711, email: "b@example.com", themeProjectId: "mixed" },
		]
		expect(legacyProjectKeys(rows, new Set())).toEqual([])
	})
})

describe("returnHcbStatus for an empty card", () => {
	test("names a cancel with nothing left, which has no requester", () => {
		expect(
			returnHcbStatus({ emptyCancel: true, grantStatus: "canceled", makerRequested: false, preActivation: false }),
		).toBe(EMPTY_CANCEL_STATUS)
	})
})

describe("returnHcbStatus", () => {
	test("a maker's own return is payable, and an admin cancel or conversion keeps HCB's status", () => {
		expect(returnHcbStatus({ grantStatus: "canceled", makerRequested: true, preActivation: false })).toBe(
			MAKER_RETURN_STATUS,
		)
		expect(returnHcbStatus({ grantStatus: "canceled", makerRequested: false, preActivation: false })).toBe("canceled")
		expect(returnHcbStatus({ grantStatus: "canceled", makerRequested: false, preActivation: true })).toBe(
			"canceled before activation",
		)
	})
})

describe("issuedGrantCents", () => {
	test("the amount HCB first gave the grant is read off its Grant disbursement, whatever later moved the amount", () => {
		const rows = [
			disbursement({ amountCents: -1972, memo: "Withdrawal from grant to Chronos" }),
			disbursement({ amountCents: 576, memo: "Topup of grant to Chronos" }),
			disbursement({ amountCents: 9724, memo: "Grant to Chronos" }),
		]
		expect(issuedGrantCents(rows)).toBe(9724)
	})

	test("no Grant disbursement means nothing is guessed", () => {
		expect(issuedGrantCents([disbursement({ amountCents: -5, memo: "Grant to Chronos" })])).toBeNull()
		expect(issuedGrantCents([])).toBeNull()
	})
})

describe("grantedCentsFromDisbursements", () => {
	test("a $10 grant topped up to its $28.53 planned total was granted $28.53, spent $27.63", () => {
		// The row for this card carries the planned $28.53, so the row amount plus the top-up read $46.16 spent.
		// Measured from the disbursements, the top-up is counted once: $28.53 granted less $0.90 returned.
		const rows = [
			disbursement({ amountCents: -90, memo: "Returning canceled grant to Srideetya" }),
			disbursement({ amountCents: -2763, memo: "Amazon" }),
			disbursement({ amountCents: 1853, memo: "Topup of grant to Srideetya" }),
			disbursement({ amountCents: 1000, memo: "Grant to Srideetya" }),
		]
		expect(grantedCentsFromDisbursements(rows)).toBe(2853)
		expect(spentFromReturn(grantedCentsFromDisbursements(rows) ?? 0, moneyBackCents(rows, team))).toBe(2763)
	})

	test("every top-up that landed counts once, buffer and site alike, and purchases and withdrawals never do", () => {
		const rows = [
			disbursement({ amountCents: 9724, memo: "Grant to Chronos" }),
			disbursement({ amountCents: 576, memo: "Topup of grant to Chronos" }),
			disbursement({ amountCents: 200, memo: "Topup of grant to Chronos" }),
			disbursement({ amountCents: -8280, memo: "Purchase at Adafruit" }),
			disbursement({ amountCents: -1972, memo: "Withdrawal from grant to Chronos" }),
		]
		expect(grantedCentsFromDisbursements(rows)).toBe(10_500)
	})

	test("a grant with no top-up was granted what it was first given", () => {
		const rows = [disbursement({ amountCents: 6432, memo: "Grant to Ellie" })]
		expect(grantedCentsFromDisbursements(rows)).toBe(6432)
	})

	test("a negative top-up row is not granted money", () => {
		const rows = [
			disbursement({ amountCents: 3200, memo: "Grant to Ellie" }),
			disbursement({ amountCents: -10, memo: "Topup of grant to Ellie" }),
		]
		expect(grantedCentsFromDisbursements(rows)).toBe(3200)
	})

	test("no Grant disbursement means nothing is guessed", () => {
		expect(
			grantedCentsFromDisbursements([disbursement({ amountCents: 576, memo: "Topup of grant to Ellie" })]),
		).toBeNull()
		expect(grantedCentsFromDisbursements([])).toBeNull()
	})
})

describe("spentFromReturn", () => {
	test("a $12 grant topped up by $10 and returned at $5 spent $17", () => {
		expect(spentFromReturn(2200, 500)).toBe(1700)
	})

	test("a $32 grant returned at $22 spent $10", () => {
		expect(spentFromReturn(3200, 2200)).toBe(1000)
	})

	test("a return larger than what was granted is not a spend figure", () => {
		expect(spentFromReturn(1000, 1200)).toBeNull()
	})
})

describe("refundSweptCents", () => {
	const returned = disbursement({
		amountCents: 276,
		createdAt: "2026-12-16T00:00:00.000Z",
		memo: "Returning canceled grant to Ellie",
		senderId: "usr_maker",
	})
	const swept = disbursement({
		amountCents: 2724,
		createdAt: "2026-12-21T00:00:00.000Z",
		memo: "Return of funds from canceled grant to Ellie",
		senderId: HCB_SYSTEM_USER_ID,
	})

	test("counts what HCB swept back after the maker's return", () => {
		expect(refundSweptCents([swept, returned])).toBe(2724)
	})

	test("ignores a return with no later sweep, an earlier sweep and a person's takeback", () => {
		expect(refundSweptCents([returned])).toBe(0)
		expect(refundSweptCents([returned, { ...swept, createdAt: "2026-12-01T00:00:00.000Z" }])).toBe(0)
		expect(refundSweptCents([returned, { ...swept, senderId: "usr_team" }])).toBe(0)
		expect(refundSweptCents([swept])).toBe(0)
	})
})
