import { describe, expect, test } from "bun:test"
import {
	disputePhaseStatusText,
	isProvisionalApproval,
	type ProvisionalApprovalReview,
	projectReviewState,
	REVIEW_STATUS_DOT,
	REVIEW_STATUS_TEXT,
	reviewChipTone,
	reviewTone,
} from "@/lib/review-state"

describe("projectReviewState", () => {
	test("attention wins: rejected, then changes, then pending", () => {
		expect(projectReviewState("rejected", "approved")).toBe("rejected")
		expect(projectReviewState("approved", "update_requested")).toBe("changes")
		expect(projectReviewState("draft", "in_review")).toBe("pending")
	})

	test("otherwise follows the current phase", () => {
		expect(projectReviewState("approved", "draft")).toBe("approved")
		expect(projectReviewState("approved", "approved")).toBe("approved")
		expect(projectReviewState("draft", "draft")).toBe("not_started")
		expect(projectReviewState("in_review", "approved")).toBe("pending")
	})
})

describe("reviewTone / reviewChipTone / labels", () => {
	test("colours each state once", () => {
		expect(reviewTone("rejected", "draft")).toBe("coral")
		expect(reviewTone("update_requested", "draft")).toBe("orange")
		expect(reviewTone("draft", "in_review")).toBe("sky")
		expect(reviewTone("approved", "approved")).toBe("teal")
		expect(reviewTone("draft", "draft")).toBe("line")
	})

	test("maps every status to a chip tone", () => {
		expect(reviewChipTone("approved")).toBe("teal")
		expect(reviewChipTone("in_review")).toBe("sky")
		expect(reviewChipTone("update_requested")).toBe("gold")
		expect(reviewChipTone("rejected")).toBe("coral")
		expect(reviewChipTone("draft")).toBe("muted")
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid or partial value for this test
		expect(reviewChipTone("BOGUS" as "draft")).toBe("muted")
	})

	test("says each status in plain words", () => {
		expect(REVIEW_STATUS_TEXT.draft).toBe("not started")
		expect(REVIEW_STATUS_TEXT.update_requested).toBe("needs changes")
		expect(REVIEW_STATUS_DOT.approved).toBe("bg-teal")
	})
})

describe("isProvisionalApproval", () => {
	const held: ProvisionalApprovalReview = {
		invalidated: false,
		pass: "FINAL",
		result: "APPROVED",
		reviewerId: "reviewer-1",
		unifiedApprovedAt: null,
	}

	test("a standing final website approval still at T1 is provisional while the phase is in review", () => {
		expect(isProvisionalApproval("in_review", [held])).toBe(true)
		expect(isProvisionalApproval("in_review", [{ ...held, result: "RETURNED" }, held])).toBe(true)
	})

	test("nothing else awaiting a first review is provisional", () => {
		expect(isProvisionalApproval("in_review", [])).toBe(false)
		expect(isProvisionalApproval("in_review", [{ ...held, result: "RETURNED" }])).toBe(false)
		expect(isProvisionalApproval("in_review", [{ ...held, pass: "FIRST" }])).toBe(false)
		expect(isProvisionalApproval("in_review", [{ ...held, invalidated: true }])).toBe(false)
		expect(isProvisionalApproval("in_review", [{ ...held, unifiedApprovedAt: "2026-12-10T00:00:00.000Z" }])).toBe(false)
		expect(isProvisionalApproval("in_review", [{ ...held, reviewerId: null }])).toBe(false)
	})

	test("an applied approval is approved, not provisional, whatever its T2 stamp", () => {
		expect(isProvisionalApproval("approved", [held])).toBe(false)
		expect(isProvisionalApproval("approved", [{ ...held, unifiedApprovedAt: "2026-12-10T00:00:00.000Z" }])).toBe(false)
		expect(isProvisionalApproval("update_requested", [held])).toBe(false)
	})
})

describe("disputePhaseStatusText", () => {
	test("names a provisional approval beside the in review it hides behind", () => {
		expect(disputePhaseStatusText("in_review", true)).toBe("in review · provisional (T1)")
		expect(disputePhaseStatusText("in_review", false)).toBe("in review")
		expect(disputePhaseStatusText("approved", true)).toBe("approved")
	})
})
