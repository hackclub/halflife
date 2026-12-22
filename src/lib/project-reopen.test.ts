import { describe, expect, mock, test } from "bun:test"
import { Theme } from "@/lib/enums"

void mock.module("@/lib/prisma8", () => ({ default: {} }))
void mock.module("@/lib/program", () => ({
	designHandInClose: () => null,
	designSubmissionsCloseAt: () => null,
	getProgramSettings: () => Promise.resolve({}),
	scheduledCloseFor: () => new Date(0),
}))

const { weeksOfThemes } = await import("@/lib/project-reopen")

describe("weeksOfThemes", () => {
	test("maps a wiped theme to its design week", () => {
		expect(weeksOfThemes(new Set([Theme.PCB]))).toEqual([1])
		expect(weeksOfThemes(new Set([Theme.PCB, Theme.CAD]))).toEqual([1, 2])
	})

	test("a warm-up has no week, and nothing wiped means no weeks", () => {
		expect(weeksOfThemes(new Set([Theme.WARMUP]))).toEqual([])
		expect(weeksOfThemes(new Set())).toEqual([])
	})
})
