import { describe, expect, test } from "bun:test"
import { PhaseStatus } from "@/lib/enums"
import {
	changedProjectKeys,
	deadlinePassedFor,
	designSubmissionsCloseAt,
	journalWindow,
	projectDescriptionLockReason,
	projectEditLockReason,
	weekCloseFor,
	workedDayFor,
} from "@/lib/program"
import { returnExtensionUntil } from "@/lib/review-extension"

const project = (designStatus: PhaseStatus, buildStatus: PhaseStatus) => ({ buildStatus, designStatus })

/** Week 1 is 7–13 September 2026, in UTC. */
const settings = {
	buildSubmissionsLastDay: "2027-01-17",
	eventStartDate: new Date("2026-09-07T00:00:00.000Z"),
	programTimezone: "UTC",
}

describe("journalWindow", () => {
	test("runs from the start of the current program week to today", () => {
		expect(journalWindow(settings, new Date("2026-09-10T12:00:00.000Z"))).toEqual({
			earliest: "2026-09-07",
			today: "2026-09-10",
		})
		expect(journalWindow(settings, new Date("2026-09-14T00:30:00.000Z"))).toEqual({
			earliest: "2026-09-14",
			today: "2026-09-14",
		})
	})

	test("allows only today before the program opens", () => {
		expect(journalWindow(settings, new Date("2026-09-02T12:00:00.000Z"))).toEqual({
			earliest: "2026-09-02",
			today: "2026-09-02",
		})
	})
})

describe("workedDayFor", () => {
	const now = new Date("2026-09-10T12:00:00.000Z")

	test("is today when no day is given", () => {
		expect(workedDayFor(settings, undefined, now)).toBe("2026-09-10")
	})

	test("accepts a day earlier in the current program week", () => {
		expect(workedDayFor(settings, "2026-09-07", now)).toBe("2026-09-07")
		expect(workedDayFor(settings, "2026-09-10", now)).toBe("2026-09-10")
	})

	test("refuses a day after today", () => {
		expect(() => workedDayFor(settings, "2026-09-11", now)).toThrow("can't be dated after today")
	})

	test("refuses a day in an earlier program week", () => {
		expect(() => workedDayFor(settings, "2026-09-06", now)).toThrow("started on 2026-09-07")
	})
})

/** The close, in epoch ms, for a set day; null when no deadline is set. */
const closesAt = (day: string | null, programTimezone = "America/New_York"): number | null =>
	designSubmissionsCloseAt({ designSubmissionsLastDay: day, programTimezone })?.getTime() ?? null

/** Whether a design can still be handed in at `now` under a set day. */
const isOpenAt = (now: string, day: string | null): boolean => {
	const closes = closesAt(day)
	return closes !== null && Date.parse(now) < closes
}

describe("designSubmissionsCloseAt", () => {
	test("closes at 11:59 PM on the set day, in the programme's timezone", () => {
		// 11:59 PM on 20 December is 4:59 AM UTC on the 21st in New York (EST, UTC-5).
		expect(closesAt("2026-12-20")).toBe(Date.parse("2026-12-21T04:59:00.000Z"))
		expect(closesAt("2026-12-20", "UTC")).toBe(Date.parse("2026-12-20T23:59:00.000Z"))
	})

	test("holds a design open until the deadline and refuses it from the minute it closes", () => {
		expect(isOpenAt("2026-12-21T04:58:59.000Z", "2026-12-20")).toBe(true)
		expect(isOpenAt("2026-12-21T04:59:00.000Z", "2026-12-20")).toBe(false)
	})

	test("moves with the day an admin sets", () => {
		expect(isOpenAt("2026-12-21T04:58:59.000Z", "2026-12-21")).toBe(true)
		expect(isOpenAt("2026-12-22T04:59:00.000Z", "2026-12-21")).toBe(false)
	})

	test("has no deadline when none is set", () => {
		expect(closesAt(null)).toBeNull()
		expect(isOpenAt("2030-01-01T00:00:00.000Z", null)).toBe(false)
	})

	test("a return on the 19th still stops at the deadline, not a week on", () => {
		// A return on 19 December earns a week (to the 26th) on the project. The hard deadline is the 20th, so from the 21st it is refused.
		const returnUntil = returnExtensionUntil(null, new Date("2026-12-19T12:00:00.000Z"))
		expect(returnUntil.getTime() > (closesAt("2026-12-20") ?? 0)).toBe(true)
		expect(isOpenAt("2026-12-21T05:00:00.000Z", "2026-12-20")).toBe(false)
	})
})

describe("hard deadlines over the week closes", () => {
	const withDeadline = { designSubmissionsLastDay: "2026-12-20", ...settings }
	const withoutDeadline = { designSubmissionsLastDay: null, ...settings }
	/** A return on the 19th earns a week, to the 26th. */
	const reach = new Date("2026-12-26T12:00:00.000Z")
	const reachLate = new Date("2027-01-20T12:00:00.000Z")

	test("a design week's extension stops at the deadline", () => {
		expect(weekCloseFor(withDeadline, 2, { projectUntil: reach }).toISOString()).toBe("2026-12-20T23:59:00.000Z")
		expect(weekCloseFor(withDeadline, 5, { projectUntil: reach }).toISOString()).toBe("2026-12-20T23:59:00.000Z")
	})

	test("only time staff give the project carries a design week past the deadline", () => {
		expect(weekCloseFor(withDeadline, 2, { weekUntil: reach }).toISOString()).toBe("2026-12-20T23:59:00.000Z")
		expect(weekCloseFor(withDeadline, 2, { reopenedUntil: reach }).toISOString()).toBe("2026-12-26T12:00:00.000Z")
		expect(weekCloseFor(withDeadline, 2, { userUntil: reach }).toISOString()).toBe("2026-12-20T23:59:00.000Z")
		expect(weekCloseFor(withDeadline, 6, { reopenedUntil: reachLate, userUntil: reachLate }).toISOString()).toBe(
			"2027-01-17T23:59:00.000Z",
		)
	})

	test("the warm-up keeps its extension, and a build week closes on the build deadline", () => {
		expect(weekCloseFor(withDeadline, 0, { projectUntil: reach }).toISOString()).toBe("2026-12-26T12:00:00.000Z")
		expect(weekCloseFor(withDeadline, 6, { projectUntil: reach }).toISOString()).toBe("2027-01-17T23:59:00.000Z")
	})

	test("with no deadline set, nothing is capped", () => {
		expect(weekCloseFor(withoutDeadline, 2, { projectUntil: reach }).toISOString()).toBe("2026-12-26T12:00:00.000Z")
	})

	test("the design deadline holds design weeks for admins too, and only design weeks", () => {
		const after = new Date("2026-12-21T05:00:00.000Z")
		expect(deadlinePassedFor(withDeadline, 2, after)).toBe(true)
		expect(deadlinePassedFor(withDeadline, 6, after)).toBe(false)
		expect(deadlinePassedFor(withDeadline, 2, new Date("2026-12-20T12:00:00.000Z"))).toBe(false)
		expect(deadlinePassedFor(withoutDeadline, 2, after)).toBe(false)
	})
})

describe("build deadline over the build weeks", () => {
	const withoutDesignDeadline = { designSubmissionsLastDay: null, ...settings }
	/** A late return that would otherwise run past the build deadline. */
	const reachLate = new Date("2027-01-20T12:00:00.000Z")

	test("every build week closes on the build deadline, and no extension moves it", () => {
		expect(weekCloseFor(withoutDesignDeadline, 6, { projectUntil: reachLate }).toISOString()).toBe(
			"2027-01-17T23:59:00.000Z",
		)
		expect(weekCloseFor(withoutDesignDeadline, 10, { projectUntil: reachLate }).toISOString()).toBe(
			"2027-01-17T23:59:00.000Z",
		)
		expect(weekCloseFor(withoutDesignDeadline, 6).toISOString()).toBe("2027-01-17T23:59:00.000Z")
	})

	test("with no build deadline, the build weeks keep the schedule and their extensions", () => {
		const withoutBuildDeadline = { designSubmissionsLastDay: null, ...settings, buildSubmissionsLastDay: null }
		expect(weekCloseFor(withoutBuildDeadline, 6, { projectUntil: reachLate }).toISOString()).toBe(
			"2027-01-20T12:00:00.000Z",
		)
	})

	test("the build deadline does not cap design weeks", () => {
		expect(weekCloseFor(withoutDesignDeadline, 5, { projectUntil: reachLate }).toISOString()).toBe(
			"2027-01-20T12:00:00.000Z",
		)
	})

	test("the build deadline holds build weeks for admins too, and only build weeks", () => {
		const after = new Date("2027-01-18T05:00:00.000Z")
		expect(deadlinePassedFor(withoutDesignDeadline, 7, after)).toBe(true)
		expect(deadlinePassedFor(withoutDesignDeadline, 7, new Date("2027-01-17T12:00:00.000Z"))).toBe(false)
		expect(deadlinePassedFor(withoutDesignDeadline, 2, after)).toBe(false)
	})
})

describe("changedProjectKeys", () => {
	test("leaves out a tier the project already has", () => {
		expect(changedProjectKeys({ requestedTier: 2 }, { description: "x", requestedTier: 2 })).toEqual(["description"])
		expect(changedProjectKeys({ requestedTier: 2 }, { requestedTier: 2 })).toEqual([])
	})

	test("keeps a tier that differs", () => {
		expect(changedProjectKeys({ requestedTier: 2 }, { requestedTier: 3 })).toEqual(["requestedTier"])
		expect(changedProjectKeys({ requestedTier: null }, { requestedTier: 1 })).toEqual(["requestedTier"])
	})

	test("keeps every other field", () => {
		expect(changedProjectKeys({ requestedTier: 1 }, { description: "x", title: "y" })).toEqual(["description", "title"])
	})

	test("leaves out a cover the project already has", () => {
		expect(
			changedProjectKeys({ coverImageKey: "covers/u/a.png", requestedTier: 2 }, { coverImageKey: "covers/u/a.png" }),
		).toEqual([])
		expect(
			changedProjectKeys({ coverImageKey: "covers/u/a.png", requestedTier: 2 }, { coverImageKey: "covers/u/b.png" }),
		).toEqual(["coverImageKey"])
		expect(changedProjectKeys({ coverImageKey: null, requestedTier: 2 }, { coverImageKey: null })).toEqual([])
	})
})

describe("projectEditLockReason", () => {
	test("freezes the details once either phase is decided", () => {
		expect(projectEditLockReason(project(PhaseStatus.approved, PhaseStatus.draft))).toBe(
			"A phase of this project has been decided, so its details are final",
		)
		expect(projectEditLockReason(project(PhaseStatus.draft, PhaseStatus.rejected))).toBe(
			"A phase of this project has been decided, so its details are final",
		)
	})

	test("says unsubmit while either phase is in review", () => {
		expect(projectEditLockReason(project(PhaseStatus.in_review, PhaseStatus.draft))).toBe(
			"In review, so it can't be edited. Unsubmit to change it",
		)
		expect(projectEditLockReason(project(PhaseStatus.approved, PhaseStatus.in_review))).toBe(
			"In review, so it can't be edited. Unsubmit to change it",
		)
	})

	test("leaves an undecided project editable", () => {
		expect(projectEditLockReason(project(PhaseStatus.draft, PhaseStatus.draft))).toBeNull()
		expect(projectEditLockReason(project(PhaseStatus.update_requested, PhaseStatus.update_requested))).toBeNull()
	})
})

describe("projectDescriptionLockReason", () => {
	test("keeps the description editable for a build after the design is decided", () => {
		expect(projectDescriptionLockReason(project(PhaseStatus.approved, PhaseStatus.draft))).toBeNull()
		expect(projectDescriptionLockReason(project(PhaseStatus.rejected, PhaseStatus.draft))).toBeNull()
		expect(projectDescriptionLockReason(project(PhaseStatus.approved, PhaseStatus.update_requested))).toBeNull()
	})

	test("freezes it while either phase is in review", () => {
		expect(projectDescriptionLockReason(project(PhaseStatus.in_review, PhaseStatus.draft))).toBe(
			"In review, so it can't be edited. Unsubmit to change it",
		)
		expect(projectDescriptionLockReason(project(PhaseStatus.approved, PhaseStatus.in_review))).toBe(
			"In review, so it can't be edited. Unsubmit to change it",
		)
	})

	test("freezes it once the build is decided", () => {
		expect(projectDescriptionLockReason(project(PhaseStatus.approved, PhaseStatus.approved))).toBe(
			"The build has been decided, so its description is final",
		)
		expect(projectDescriptionLockReason(project(PhaseStatus.approved, PhaseStatus.rejected))).toBe(
			"The build has been decided, so its description is final",
		)
	})
})
