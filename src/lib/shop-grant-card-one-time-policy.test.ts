import { describe, expect, test } from "bun:test"
import { type OneTimeCandidate, oneTimeDecision } from "@/lib/shop-grant-card-one-time-policy"

const ready = (overrides: Partial<OneTimeCandidate> = {}): OneTimeCandidate => ({
	balanceCents: 1850,
	cardEmail: "maker@example.com",
	grantEmail: "Maker@Example.com",
	grantedCents: 1850,
	grantStatus: "active",
	hasCard: false,
	spentCents: null,
	targetCents: 1850,
	...overrides,
})

const refusedWith = (candidate: OneTimeCandidate) => {
	const decision = oneTimeDecision(candidate)
	if (decision.flip) throw new Error("expected the card to be refused")
	return decision.reason
}

describe("oneTimeDecision", () => {
	test("an unspent card that holds its coins is flipped", () => {
		expect(oneTimeDecision(ready())).toEqual({ flip: true })
	})

	test("an activated card nobody has spent from is flipped", () => {
		expect(oneTimeDecision(ready({ hasCard: true, spentCents: 0 }))).toEqual({ flip: true })
	})

	test("a card that has been spent from stays reusable", () => {
		expect(refusedWith(ready({ hasCard: true, spentCents: 300 }))).toContain("already been spent")
	})

	test("a card whose spend HCB did not report is left alone", () => {
		expect(refusedWith(ready({ hasCard: true, spentCents: null }))).toContain("did not say what the card has spent")
	})

	test("a card still short of its coins waits for the top-up", () => {
		expect(refusedWith(ready({ grantedCents: 1000 }))).toContain("Short $8.50")
	})

	test("a grant addressed to somebody else is refused", () => {
		expect(refusedWith(ready({ grantEmail: "someone@example.com" }))).toContain("different owner")
		expect(refusedWith(ready({ grantEmail: null }))).toContain("did not report the grant's owner")
	})

	test("a closed grant is refused", () => {
		expect(refusedWith(ready({ grantStatus: "canceled" }))).toContain("canceled")
		expect(refusedWith(ready({ grantStatus: null }))).toContain("did not report the grant's status")
	})

	test("a grant with no balance left, or no balance reported, is refused", () => {
		expect(refusedWith(ready({ balanceCents: 0 }))).toContain("no balance left")
		expect(refusedWith(ready({ balanceCents: null }))).toContain("did not report the grant's balance")
	})

	test("an order with no coins has nothing to hold", () => {
		expect(refusedWith(ready({ targetCents: null }))).toContain("no coin value")
	})
})
