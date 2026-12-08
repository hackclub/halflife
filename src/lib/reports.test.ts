import { describe, expect, test } from "bun:test"
import { ReportTarget } from "@/lib/enums"
import { isAutoTakedownTarget, shouldAutoHideReportedContent } from "@/lib/reports"

describe("automatic takedown policy", () => {
	test("only feed content is removed automatically", () => {
		expect(isAutoTakedownTarget(ReportTarget.REEL)).toBe(true)
		expect(isAutoTakedownTarget(ReportTarget.REEL_COMMENT)).toBe(true)
		expect(isAutoTakedownTarget(ReportTarget.PROJECT)).toBe(false)
		expect(isAutoTakedownTarget(ReportTarget.USER)).toBe(false)
		expect(isAutoTakedownTarget(ReportTarget.DEVLOG)).toBe(false)
	})

	test("the threshold is inclusive and zero disables it", () => {
		expect(shouldAutoHideReportedContent(ReportTarget.REEL, 2, 3)).toBe(false)
		expect(shouldAutoHideReportedContent(ReportTarget.REEL, 3, 3)).toBe(true)
		expect(shouldAutoHideReportedContent(ReportTarget.REEL, 4, 3)).toBe(true)
		expect(shouldAutoHideReportedContent(ReportTarget.REEL, 99, 0)).toBe(false)
		expect(shouldAutoHideReportedContent(ReportTarget.REEL, 99, -1)).toBe(false)
	})

	test("a queued-only target never auto-hides", () => {
		expect(shouldAutoHideReportedContent(ReportTarget.PROJECT, 100, 3)).toBe(false)
		expect(shouldAutoHideReportedContent(ReportTarget.USER, 100, 3)).toBe(false)
		expect(shouldAutoHideReportedContent(ReportTarget.DEVLOG, 100, 3)).toBe(false)
	})
})
