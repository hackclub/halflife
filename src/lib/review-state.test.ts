import { describe, expect, test } from "bun:test"
import {
	approvalStage,
	type DisputeHandIn,
	disputePhaseStatusBadgeTone,
	disputePhaseStatusText,
	disputeResubmissions,
	isProvisionalApproval,
	type LatestFinalReview,
	latestFinalResult,
	type ProvisionalApprovalReview,
	projectReviewState,
	queueLabel,
	REVIEW_STATUS_DOT,
	REVIEW_STATUS_TEXT,
	reviewChipTone,
	reviewTone,
	waitingLabel,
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

describe("approvalStage", () => {
	const held: ProvisionalApprovalReview = {
		invalidated: false,
		pass: "FINAL",
		result: "APPROVED",
		reviewerId: "reviewer-1",
		unifiedApprovedAt: null,
	}

	test("a final website approval is T1 until its T2 stamp, then T2", () => {
		expect(approvalStage(held)).toBe("T1")
		expect(approvalStage({ ...held, unifiedApprovedAt: "2026-12-10T00:00:00.000Z" })).toBe("T2")
	})

	test("an overturned approval keeps the stage it reached", () => {
		expect(approvalStage({ ...held, invalidated: true })).toBe("T1")
	})

	test("returns, rejections, first-pass and reviewer-less approvals have no stage", () => {
		expect(approvalStage({ ...held, result: "RETURNED" })).toBeNull()
		expect(approvalStage({ ...held, result: "REJECTED" })).toBeNull()
		expect(approvalStage({ ...held, pass: "FIRST" })).toBeNull()
		expect(approvalStage({ ...held, reviewerId: null })).toBeNull()
	})
})

const finalReview = (overrides: Partial<LatestFinalReview>): LatestFinalReview => ({
	createdAt: new Date("2026-11-01T00:00:00.000Z"),
	invalidated: false,
	pass: "FINAL",
	result: "RETURNED",
	reviewerId: "reviewer-1",
	...overrides,
})

describe("latestFinalResult", () => {
	test("the newest standing final website review is the result", () => {
		const reviews = [
			finalReview({ result: "APPROVED" }),
			finalReview({ createdAt: new Date("2026-12-01T00:00:00.000Z"), result: "REJECTED" }),
		]
		expect(latestFinalResult(reviews)).toBe("REJECTED")
		expect(latestFinalResult(reviews.toReversed())).toBe("REJECTED")
	})

	test("overturned, first-pass and reviewer-less reviews do not count", () => {
		const reviews = [
			finalReview({ result: "APPROVED" }),
			finalReview({ createdAt: new Date("2026-12-01T00:00:00.000Z"), invalidated: true, result: "REJECTED" }),
			finalReview({ createdAt: new Date("2026-12-02T00:00:00.000Z"), pass: "FIRST", result: "REJECTED" }),
			finalReview({ createdAt: new Date("2026-12-03T00:00:00.000Z"), result: "REJECTED", reviewerId: null }),
		]
		expect(latestFinalResult(reviews)).toBe("APPROVED")
		expect(latestFinalResult([])).toBeNull()
	})
})

describe("disputePhaseStatusBadgeTone", () => {
	test("a held T1 approval is greenish-blue while the phase waits at T2", () => {
		expect(disputePhaseStatusBadgeTone("in_review", true, "APPROVED")).toBe("success")
	})

	test("a standing T1 rejection is reddish-blue and a resubmission after a return is light yellow", () => {
		expect(disputePhaseStatusBadgeTone("in_review", false, "REJECTED")).toBe("violet")
		expect(disputePhaseStatusBadgeTone("in_review", false, "RETURNED")).toBe("gold")
	})

	test("in review with no standing T1 decision keeps the sky tone", () => {
		expect(disputePhaseStatusBadgeTone("in_review", false, null)).toBe("info")
		expect(disputePhaseStatusBadgeTone("in_review", false, "APPROVED")).toBe("info")
	})

	test("decided phases keep their own tones whatever came before", () => {
		expect(disputePhaseStatusBadgeTone("approved", false, "RETURNED")).toBe("success")
		expect(disputePhaseStatusBadgeTone("rejected", false, "REJECTED")).toBe("danger")
		expect(disputePhaseStatusBadgeTone("update_requested", false, "RETURNED")).toBe("warning")
	})
})

describe("disputePhaseStatusText", () => {
	test("names the T1 outcome beside the in review it hides behind", () => {
		expect(disputePhaseStatusText("in_review", true, "APPROVED")).toBe("in review · T1 approval")
		expect(disputePhaseStatusText("in_review", false, "REJECTED")).toBe("in review · T1 rejection")
		expect(disputePhaseStatusText("in_review", false, "RETURNED")).toBe("in review · resubmitted")
		expect(disputePhaseStatusText("in_review", false, null)).toBe("in review")
		expect(disputePhaseStatusText("in_review", false, "APPROVED")).toBe("in review")
		expect(disputePhaseStatusText("approved", true, "REJECTED")).toBe("approved")
	})
})

describe("waitingLabel / queueLabel", () => {
	test("says a wait in whole days", () => {
		expect(waitingLabel(0)).toBe("waiting less than a day")
		expect(waitingLabel(-2)).toBe("waiting less than a day")
		expect(waitingLabel(1)).toBe("waiting 1 day")
		expect(waitingLabel(6)).toBe("waiting 6 days")
	})

	test("places a hand-in in the queue by how many older hand-ins are ahead of it", () => {
		expect(queueLabel(0)).toBe("at the front of the review queue")
		expect(queueLabel(1)).toBe("2nd in the review queue")
		expect(queueLabel(2)).toBe("3rd in the review queue")
		expect(queueLabel(3)).toBe("4th in the review queue")
		expect(queueLabel(10)).toBe("11th in the review queue")
		expect(queueLabel(11)).toBe("12th in the review queue")
		expect(queueLabel(12)).toBe("13th in the review queue")
		expect(queueLabel(20)).toBe("21st in the review queue")
		expect(queueLabel(21)).toBe("22nd in the review queue")
		expect(queueLabel(22)).toBe("23rd in the review queue")
		expect(queueLabel(110)).toBe("111th in the review queue")
		expect(queueLabel(120)).toBe("121st in the review queue")
	})
})

describe("disputeResubmissions", () => {
	const current: DisputeHandIn = { createdAt: new Date("2026-11-22T17:32:00.000Z"), id: "ship-2", phase: "DESIGN" }

	test("marks every other same-phase hand-in at its own time, later ones as resubmitted", () => {
		const submissions: DisputeHandIn[] = [
			{ createdAt: new Date("2026-10-19T00:00:00.000Z"), id: "ship-1", phase: "DESIGN" },
			current,
			{ createdAt: new Date("2026-11-22T23:30:00.000Z"), id: "ship-3", phase: "DESIGN" },
			{ createdAt: new Date("2026-11-23T00:00:00.000Z"), id: "ship-4", phase: "BUILD" },
		]
		expect(disputeResubmissions(submissions, "DESIGN", current)).toEqual([
			{ at: Date.parse("2026-10-19T00:00:00.000Z"), id: "ship-1", label: "handed in" },
			{ at: Date.parse("2026-11-22T23:30:00.000Z"), id: "ship-3", label: "resubmitted" },
		])
	})

	test("a hand-in still awaiting its first review is marked from the submissions list alone", () => {
		const pendingResubmission: DisputeHandIn = {
			createdAt: new Date("2026-11-22T23:30:00.000Z"),
			id: "ship-3",
			phase: "DESIGN",
		}
		expect(disputeResubmissions([current, pendingResubmission], "DESIGN", current)).toEqual([
			{ at: pendingResubmission.createdAt.getTime(), id: "ship-3", label: "resubmitted" },
		])
	})

	test("the disputed hand-in on its own leaves no markers", () => {
		expect(disputeResubmissions([current], "DESIGN", current)).toEqual([])
	})
})
