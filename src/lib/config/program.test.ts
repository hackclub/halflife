import { describe, expect, test } from "bun:test"
import {
	getThemeDef,
	MAX_WARMUP_PROJECTS,
	projectDisplayTitle,
	scheduledWeekFor,
	scheduleForWeek,
	submissionReelKey,
	themeForDesignWeek,
} from "@/lib/config/program"
import { Phase, Theme } from "@/lib/enums"

describe("getThemeDef", () => {
	test("reads a theme and rejects the unknown", () => {
		expect(getThemeDef(Theme.PCB).label).toBe("PCBs")
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid or partial value for this test
		expect(() => getThemeDef("NOPE" as Theme)).toThrow("Unknown theme: NOPE")
	})

	test("warm-up projects are capped", () => {
		expect(MAX_WARMUP_PROJECTS).toBe(3)
	})
})

describe("projectDisplayTitle", () => {
	test("falls back to the week's label for a blank title", () => {
		expect(projectDisplayTitle({ theme: Theme.PCB, title: "" })).toBe("PCBs")
		expect(projectDisplayTitle({ theme: Theme.PCB, title: "  Mine  " })).toBe("Mine")
	})
})

describe("schedule", () => {
	test("maps weeks to theme and phase", () => {
		expect(scheduleForWeek(1)?.theme.id).toBe(Theme.PCB)
		expect(scheduleForWeek(1)?.phase).toBe(Phase.DESIGN)
		expect(scheduleForWeek(6)?.phase).toBe(Phase.BUILD)
		expect(scheduleForWeek(99)).toBeNull()
	})

	test("inverts the schedule both ways", () => {
		expect(scheduledWeekFor(Theme.PCB, Phase.DESIGN)).toBe(1)
		expect(scheduledWeekFor(Theme.PCB, Phase.BUILD)).toBe(6)
		expect(themeForDesignWeek(1)).toBe(Theme.PCB)
		expect(themeForDesignWeek(6)).toBeNull()
	})

	test("names a phase's closing reel by its scheduled week", () => {
		expect(submissionReelKey("project-1", Theme.PCB, Phase.DESIGN)).toBe("w1-reel-submission")
		expect(submissionReelKey("project-1", Theme.PCB, Phase.BUILD)).toBe("w6-reel-submission")
		expect(submissionReelKey("project-1", Theme.BREADBOARD_COMPUTER, Phase.BUILD)).toBe("w10-reel-submission")
	})

	test("names a warm-up's closing reel by its project, for either phase", () => {
		expect(submissionReelKey("project-1", Theme.WARMUP, Phase.DESIGN)).toBe("wu-project-1-reel-submission")
		expect(submissionReelKey("project-1", Theme.WARMUP, Phase.BUILD)).toBe("wu-project-1-reel-submission")
	})
})
