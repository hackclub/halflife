import { describe, expect, test } from "bun:test"
import { HcbGrantCardStatus, ShopOrderStatus } from "@/lib/enums"
import {
	buyerOwnerVerdict,
	isClosedGrantStatus,
	type LockReleaseCandidate,
	type LockUpdateCandidate,
	lockReleaseBlockReason,
	lockUpdateDue,
	prizeTopUpCoins,
	type ShopTopUpCandidate,
	shopCardTargetCents,
	shopTopUpSkipReason,
	topUpShortfallCents,
} from "@/lib/shop-grant-card-topup-policy"

const ready = (overrides: Partial<ShopTopUpCandidate> = {}): ShopTopUpCandidate => ({
	cardEmail: "maker@example.com",
	cardStatus: HcbGrantCardStatus.ISSUED,
	grantEmail: "maker@example.com",
	grantedCents: 1850,
	grantStatus: "active",
	hcbMerchantLock: ["m1", "m2"],
	itemMerchantIds: ["m1", "m2"],
	merchantLockReleased: false,
	orderStatus: ShopOrderStatus.FULFILLED,
	payoutBlock: null,
	targetCents: 4000,
	verified: true,
	...overrides,
})

describe("shopCardTargetCents", () => {
	test("is the coins spent, at a dollar a coin", () => {
		expect(shopCardTargetCents(40)).toBe(4000)
		expect(shopCardTargetCents(1)).toBe(100)
	})

	test("is null when nothing was spent", () => {
		expect(shopCardTargetCents(0)).toBeNull()
		expect(shopCardTargetCents(-5)).toBeNull()
	})
})

describe("topUpShortfallCents", () => {
	test("is the difference between the target and what HCB has granted", () => {
		expect(topUpShortfallCents(4000, 1850)).toBe(2150)
	})

	test("is zero, never negative, when the card is already at or above target", () => {
		expect(topUpShortfallCents(4000, 4000)).toBe(0)
		expect(topUpShortfallCents(1000, 4000)).toBe(0)
	})
})

describe("isClosedGrantStatus", () => {
	test("cancelled, returned and expired grants are closed", () => {
		for (const status of ["canceled", "canceled by maker", "returned", "expired"])
			expect(isClosedGrantStatus(status)).toBe(true)
	})

	test("an open grant is not closed", () => {
		expect(isClosedGrantStatus("active")).toBe(false)
		expect(isClosedGrantStatus("pending")).toBe(false)
	})
})

describe("shopTopUpSkipReason", () => {
	test("an issued card on a fulfilled order, with matching locks and more coins than granted, is topped up", () => {
		expect(shopTopUpSkipReason(ready())).toBeNull()
	})

	test("a card that is not issued is left alone", () => {
		expect(shopTopUpSkipReason(ready({ cardStatus: HcbGrantCardStatus.AMBIGUOUS }))).toBe("The card is not issued")
	})

	test("an order that is not fulfilled is left alone", () => {
		expect(shopTopUpSkipReason(ready({ orderStatus: ShopOrderStatus.PENDING }))).toBe("The order is not fulfilled")
	})

	test("a grant HCB reports as closed is left alone", () => {
		expect(shopTopUpSkipReason(ready({ grantStatus: "canceled by maker" }))).toBe(
			"HCB shows the grant as canceled by maker",
		)
	})

	test("a grant whose owner HCB does not report, or reports as someone else, is left alone", () => {
		expect(shopTopUpSkipReason(ready({ grantEmail: null }))).toBe("HCB did not report the grant's owner")
		expect(shopTopUpSkipReason(ready({ grantEmail: "someone@example.com" }))).toBe(
			"HCB reports a different owner for the grant",
		)
	})

	test("the owner check ignores case and stray spaces", () => {
		expect(shopTopUpSkipReason(ready({ grantEmail: " Maker@Example.com " }))).toBeNull()
	})

	test("a grant with no reported status is left alone", () => {
		expect(shopTopUpSkipReason(ready({ grantStatus: null }))).toBe("HCB did not report the grant's status")
	})

	test("a payout block and an unverified buyer are left alone", () => {
		expect(shopTopUpSkipReason(ready({ payoutBlock: "The account is suspended" }))).toBe("The account is suspended")
		expect(shopTopUpSkipReason(ready({ verified: false }))).toBe("The buyer's identity is not verified")
	})

	test("an order with no coin amount is left alone", () => {
		expect(shopTopUpSkipReason(ready({ targetCents: null }))).toBe("The order has no coin amount")
	})

	test("an item with no merchant list is left alone, so extra money is never unrestricted", () => {
		expect(shopTopUpSkipReason(ready({ hcbMerchantLock: [], itemMerchantIds: [] }))).toBe(
			"The item has no merchant list, so extra money would be unrestricted",
		)
	})

	test("a card whose HCB lock is unknown is left alone", () => {
		expect(shopTopUpSkipReason(ready({ hcbMerchantLock: null }))).toBe("HCB did not report the card's merchant lock")
	})

	test("a card whose lock differs from the item's list is left alone", () => {
		expect(shopTopUpSkipReason(ready({ hcbMerchantLock: ["m1"] }))).toBe(
			"The card's merchant lock differs from the item's list",
		)
	})

	test("a lock with the same merchants in another order still matches", () => {
		expect(shopTopUpSkipReason(ready({ hcbMerchantLock: ["m2", "m1"] }))).toBeNull()
	})

	test("a card already at or above the coins spent is left alone and listed", () => {
		expect(shopTopUpSkipReason(ready({ grantedCents: 4000 }))).toBe("Already at or above the coins spent")
		expect(shopTopUpSkipReason(ready({ grantedCents: 5000 }))).toBe("Already at or above the coins spent")
	})

	test("a card whose lock an admin released is never topped up, even when its lock differs", () => {
		expect(shopTopUpSkipReason(ready({ hcbMerchantLock: [], merchantLockReleased: true }))).toBe(
			"An admin released this card's merchant lock, so it is not topped up",
		)
	})
})

const lock = (overrides: Partial<LockUpdateCandidate> = {}): LockUpdateCandidate => ({
	cardEmail: "maker@example.com",
	cardStatus: HcbGrantCardStatus.ISSUED,
	grantEmail: "maker@example.com",
	grantStatus: "active",
	hcbMerchantLock: ["m1"],
	itemMerchantIds: ["m1", "m2"],
	merchantLockReleased: false,
	...overrides,
})

describe("lockUpdateDue", () => {
	test("an issued card whose lock differs from its item's list is due an update", () => {
		expect(lockUpdateDue(lock())).toBe(true)
	})

	test("a card an admin released is never pushed back onto its item's list", () => {
		expect(lockUpdateDue(lock({ hcbMerchantLock: [], merchantLockReleased: true }))).toBe(false)
	})

	test("releasing one card leaves the others on the same item due an update", () => {
		expect(lockUpdateDue(lock({ merchantLockReleased: false }))).toBe(true)
	})

	test("a card whose lock already matches is not due", () => {
		expect(lockUpdateDue(lock({ hcbMerchantLock: ["m2", "m1"] }))).toBe(false)
	})

	test("an item with no list is never pushed out, so no card is made unrestricted", () => {
		expect(lockUpdateDue(lock({ itemMerchantIds: [] }))).toBe(false)
	})

	test("a card HCB reports no lock for is left alone", () => {
		expect(lockUpdateDue(lock({ hcbMerchantLock: null }))).toBe(false)
	})

	test("a closed grant, or one with another owner, is left alone", () => {
		expect(lockUpdateDue(lock({ grantStatus: "canceled" }))).toBe(false)
		expect(lockUpdateDue(lock({ grantEmail: "someone@example.com" }))).toBe(false)
	})

	test("a card that is not issued is left alone", () => {
		expect(lockUpdateDue(lock({ cardStatus: HcbGrantCardStatus.AMBIGUOUS }))).toBe(false)
	})
})

const release = (overrides: Partial<LockReleaseCandidate> = {}): LockReleaseCandidate => ({
	cardEmail: "maker@example.com",
	cardStatus: HcbGrantCardStatus.ISSUED,
	grantEmail: "maker@example.com",
	grantStatus: "active",
	hasGrant: true,
	merchantLockReleased: false,
	...overrides,
})

describe("lockReleaseBlockReason", () => {
	test("an issued card on an open grant, owned by its buyer, can be released", () => {
		expect(lockReleaseBlockReason(release())).toBeNull()
	})

	test("a card already released is refused, so a second press sends nothing to HCB", () => {
		expect(lockReleaseBlockReason(release({ merchantLockReleased: true }))).toBe(
			"This card's merchant lock was already released",
		)
	})

	test("a card that is not issued is refused", () => {
		expect(lockReleaseBlockReason(release({ cardStatus: HcbGrantCardStatus.AMBIGUOUS }))).toBe(
			"Only an issued card's merchant lock can be released",
		)
	})

	test("a card HCB has no grant for, or a grant that is closed or has another owner, is refused", () => {
		expect(lockReleaseBlockReason(release({ hasGrant: false }))).toBe("HCB has no grant for this card")
		expect(lockReleaseBlockReason(release({ grantStatus: "canceled" }))).toBe("HCB shows the grant as canceled")
		expect(lockReleaseBlockReason(release({ grantEmail: "someone@example.com" }))).toBe(
			"HCB reports a different owner for the grant",
		)
	})
})

describe("buyerOwnerVerdict", () => {
	const base = {
		addresseeEmail: "maker@example.com",
		buyerEmail: "Maker@Example.com",
		ownerId: "usr_1",
		storedOwnerId: "usr_1",
	}

	test("a stored owner id that still matches, with the email matching, is paid and records nothing new", () => {
		expect(buyerOwnerVerdict(base)).toEqual({ ok: true, recordOwnerId: null })
	})

	test("a grant addressed to someone else is refused, even when the owner id matches", () => {
		expect(buyerOwnerVerdict({ ...base, addresseeEmail: "other@example.com" }).ok).toBe(false)
	})

	test("a grant HCB names no addressee for is refused", () => {
		expect(buyerOwnerVerdict({ ...base, addresseeEmail: null }).ok).toBe(false)
	})

	test("a stored owner id that HCB now reports differently is refused, even with the email matching", () => {
		expect(buyerOwnerVerdict({ ...base, ownerId: "usr_2" }).ok).toBe(false)
	})

	test("a stored owner id that HCB no longer reports at all is refused", () => {
		expect(buyerOwnerVerdict({ ...base, ownerId: null })).toEqual({
			ok: false,
			reason: "HCB's owner for this grant is no longer the account it was issued to, so nothing was sent",
		})
	})

	test("a grant with no stored id is accepted on the email, and records the id HCB reports", () => {
		expect(buyerOwnerVerdict({ ...base, storedOwnerId: null })).toEqual({ ok: true, recordOwnerId: "usr_1" })
	})

	test("a grant with no stored id and no id from HCB is accepted on the email alone, recording nothing", () => {
		expect(buyerOwnerVerdict({ ...base, ownerId: null, storedOwnerId: null })).toEqual({
			ok: true,
			recordOwnerId: null,
		})
	})
})

describe("prizeTopUpCoins", () => {
	test("a dollar costs a coin", () => {
		expect(prizeTopUpCoins(100)).toBe(1)
		expect(prizeTopUpCoins(2500)).toBe(25)
	})

	test("part of a dollar still costs a whole coin", () => {
		expect(prizeTopUpCoins(1)).toBe(1)
		expect(prizeTopUpCoins(101)).toBe(2)
	})
})
