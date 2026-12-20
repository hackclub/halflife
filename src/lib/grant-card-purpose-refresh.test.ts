import { describe, expect, test } from "bun:test"
import { grantCardPurpose } from "@/lib/grant-card-policy"
import { legacyGrantCardPurposes, planPurposeRefresh } from "@/lib/grant-card-purpose-refresh"

const ORIGIN = "https://halflife.hackclub.com"
const target = grantCardPurpose("Robot arm")

describe("planPurposeRefresh", () => {
	test("a purpose HCB already shows as the current wording is left as it is", () => {
		expect(planPurposeRefresh({ legacy: new Set(), listed: target, stored: target, target })).toEqual({
			kind: "current",
			recordStored: false,
		})
	})

	test("a row still holding an older value catches up when HCB already shows the current wording", () => {
		expect(planPurposeRefresh({ legacy: new Set(), listed: target, stored: "Half Life parts", target })).toEqual({
			kind: "current",
			recordStored: true,
		})
	})

	test("a purpose HCB shows exactly as the row recorded it is rewritten", () => {
		const stored = "Half Life parts – Robot"
		expect(planPurposeRefresh({ legacy: new Set(), listed: stored, stored, target })).toEqual({ kind: "rewrite" })
	})

	test("a purpose someone edited on HCB is left alone, even when the row has an older value", () => {
		expect(
			planPurposeRefresh({
				legacy: new Set(["Half Life parts"]),
				listed: "Half Life parts – Soldering kit by admin",
				stored: "Half Life parts – Robot",
				target,
			}),
		).toEqual({ kind: "skip", reason: "Purpose was edited on HCB" })
	})

	test("a purpose that is a known old wording but no longer matches the row is left alone", () => {
		expect(
			planPurposeRefresh({
				legacy: new Set(["Half Life parts"]),
				listed: "Half Life parts",
				stored: "Half Life parts – Robot",
				target,
			}),
		).toEqual({ kind: "skip", reason: "Purpose was edited on HCB" })
	})

	test("a row from before the purpose was recorded is rewritten when HCB shows a wording Half Life used", () => {
		const legacy = legacyGrantCardPurposes("prj_1", ORIGIN)
		expect(planPurposeRefresh({ legacy, listed: "Half Life parts", stored: null, target })).toEqual({ kind: "rewrite" })
		expect(planPurposeRefresh({ legacy, listed: "Half Life parts – HL:prj_1", stored: null, target })).toEqual({
			kind: "rewrite",
		})
		expect(
			planPurposeRefresh({ legacy, listed: `Half Life parts – ${ORIGIN}/projects/prj_1`, stored: null, target }),
		).toEqual({ kind: "rewrite" })
	})

	test("a row from before the purpose was recorded is left alone when HCB shows something Half Life did not write", () => {
		const legacy = legacyGrantCardPurposes("prj_1", ORIGIN)
		expect(planPurposeRefresh({ legacy, listed: "Half Life parts – Soldering kit", stored: null, target })).toEqual({
			kind: "skip",
			reason: "Purpose is not a wording Half Life used for this project",
		})
	})

	test("an old wording for another project is not rewritten", () => {
		const legacy = legacyGrantCardPurposes("prj_1", ORIGIN)
		expect(planPurposeRefresh({ legacy, listed: "Half Life parts – HL:prj_2", stored: null, target }).kind).toBe("skip")
	})

	test("a grant HCB shows no purpose for is left alone", () => {
		expect(planPurposeRefresh({ legacy: new Set(), listed: null, stored: "Half Life parts", target })).toEqual({
			kind: "skip",
			reason: "HCB did not show a purpose",
		})
	})
})

describe("legacyGrantCardPurposes", () => {
	test("names the bare line, the marker and the project link, and drops the link without an origin", () => {
		expect([...legacyGrantCardPurposes("prj_1", ORIGIN)].toSorted()).toEqual(
			["Half Life parts", "Half Life parts – HL:prj_1", `Half Life parts – ${ORIGIN}/projects/prj_1`].toSorted(),
		)
		expect([...legacyGrantCardPurposes("prj_1", null)].toSorted()).toEqual(
			["Half Life parts", "Half Life parts – HL:prj_1"].toSorted(),
		)
	})
})
