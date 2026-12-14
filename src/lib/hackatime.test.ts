import { describe, expect, test } from "bun:test"
import { THEMES } from "@/lib/config/program"
import { Phase, Theme } from "@/lib/enums"
import {
	phaseWeekWindowSeconds,
	projectSecondsFrom,
	projectsByName,
	windowIntersection,
	windowRemainder,
	windowsOverlap,
} from "@/lib/hackatime"

describe("projectSecondsFrom", () => {
	test("adds every entry Hackatime lists under one name", () => {
		const body = {
			data: {
				projects: [
					{ name: "Other", total_seconds: 1260 },
					{ name: "stasis", total_seconds: 3600 },
					{ name: "Other", total_seconds: 540 },
				],
			},
		}
		expect(projectSecondsFrom(body, "Other")).toEqual({ seconds: 1800, stale: false })
	})

	test("a name missing from the list is not a fresh zero", () => {
		const body = { data: { projects: [{ name: "stasis", total_seconds: 3600 }] } }
		expect(projectSecondsFrom(body, "Other")).toMatchObject({ notFound: true, seconds: 0, stale: true })
	})

	test("a listed project whose total is not a number is stale, not a live zero", () => {
		// A shape change must not look like "nothing logged", which an approval would freeze as the paid figure.
		for (const total of ["3600", null, undefined])
			expect(
				projectSecondsFrom({ data: { projects: [{ name: "stasis", total_seconds: total }] } }, "stasis"),
			).toMatchObject({ seconds: 0, stale: true })
	})
})

describe("projectsByName", () => {
	test("keeps one entry per project name, adding the time under it", () => {
		expect(
			projectsByName([
				{ name: "Other", total_seconds: 1260 },
				{ name: "stasis", total_seconds: 3600 },
				{ name: "Other", total_seconds: 0 },
			]),
		).toEqual([
			{ name: "Other", totalSeconds: 1260 },
			{ name: "stasis", totalSeconds: 3600 },
		])
	})

	test("leaves an already-unique list in order", () => {
		expect(
			projectsByName([
				{ name: "b", total_seconds: 2 },
				{ name: "a", total_seconds: 1 },
			]),
		).toEqual([
			{ name: "b", totalSeconds: 2 },
			{ name: "a", totalSeconds: 1 },
		])
	})
})

describe("windowsOverlap", () => {
	const design = { fromSeconds: 0, toSeconds: 100 }

	test("separate weeks do not overlap, in either order", () => {
		const build = { fromSeconds: 200, toSeconds: 300 }
		expect(windowsOverlap(design, build)).toBe(false)
		expect(windowsOverlap(build, design)).toBe(false)
	})

	test("neighbouring weeks stay apart across the minute to midnight", () => {
		expect(windowsOverlap(design, { fromSeconds: 160, toSeconds: 260 })).toBe(false)
	})

	test("a shared instant overlaps, including touching at a second and containment", () => {
		expect(windowsOverlap(design, { fromSeconds: 100, toSeconds: 200 })).toBe(true)
		expect(windowsOverlap(design, { fromSeconds: 50, toSeconds: 60 })).toBe(true)
		expect(windowsOverlap(design, design)).toBe(true)
	})
})

describe("windowIntersection", () => {
	test("is null for separate weeks, in either order", () => {
		expect(windowIntersection({ fromSeconds: 0, toSeconds: 100 }, { fromSeconds: 200, toSeconds: 300 })).toBeNull()
		expect(windowIntersection({ fromSeconds: 200, toSeconds: 300 }, { fromSeconds: 0, toSeconds: 100 })).toBeNull()
	})

	test("is the shared stretch for a partial overlap, containment and touching", () => {
		expect(windowIntersection({ fromSeconds: 0, toSeconds: 100 }, { fromSeconds: 60, toSeconds: 200 })).toEqual({
			fromSeconds: 60,
			toSeconds: 100,
		})
		expect(windowIntersection({ fromSeconds: 200, toSeconds: 300 }, { fromSeconds: 0, toSeconds: 1000 })).toEqual({
			fromSeconds: 200,
			toSeconds: 300,
		})
		expect(windowIntersection({ fromSeconds: 0, toSeconds: 100 }, { fromSeconds: 100, toSeconds: 200 })).toEqual({
			fromSeconds: 100,
			toSeconds: 100,
		})
	})
})

describe("windowRemainder", () => {
	test("leaves the window alone without a cut", () => {
		expect(windowRemainder({ fromSeconds: 10, toSeconds: 20 }, null)).toEqual([{ fromSeconds: 10, toSeconds: 20 }])
	})

	test("a cut through the middle leaves both sides, off the cut's own seconds", () => {
		expect(windowRemainder({ fromSeconds: 0, toSeconds: 100 }, { fromSeconds: 40, toSeconds: 60 })).toEqual([
			{ fromSeconds: 0, toSeconds: 39 },
			{ fromSeconds: 61, toSeconds: 100 },
		])
	})

	test("a cut covering the start – the build block's shape – leaves only the tail", () => {
		expect(windowRemainder({ fromSeconds: 100, toSeconds: 300 }, { fromSeconds: 100, toSeconds: 200 })).toEqual([
			{ fromSeconds: 201, toSeconds: 300 },
		])
		expect(windowRemainder({ fromSeconds: 100, toSeconds: 300 }, { fromSeconds: 0, toSeconds: 400 })).toEqual([])
	})
})

describe("phaseWeekWindowSeconds", () => {
	const monday = new Date("2026-09-14T00:00:00Z")
	const settings = {
		buildSubmissionsLastDay: null,
		designSubmissionsLastDay: null,
		eventStartDate: monday,
		programTimezone: "UTC",
	}

	test("the start is the Monday the week opens on, and the end is Sunday 11:59PM", () => {
		expect(phaseWeekWindowSeconds(settings, Theme.PCB, Phase.DESIGN, {})).toEqual({
			fromSeconds: 1_789_344_000,
			toSeconds: 1_789_948_740,
		})
	})

	test("a theme's design and build windows never overlap on the scheduled calendar", () => {
		for (const theme of THEMES) {
			const design = phaseWeekWindowSeconds(settings, theme.id, Phase.DESIGN, {})
			const build = phaseWeekWindowSeconds(settings, theme.id, Phase.BUILD, {})
			if (!design || !build) throw new Error(`no window for ${theme.id}`)
			expect(windowsOverlap(design, build)).toBe(false)
		}
	})

	test("a phase with no week in the calendar has no window", () => {
		expect(phaseWeekWindowSeconds(settings, Theme.WARMUP, Phase.DESIGN, {})).toBeNull()
	})

	test("an extension past the scheduled Sunday widens the window", () => {
		expect(
			phaseWeekWindowSeconds(settings, Theme.PCB, Phase.DESIGN, {
				userUntil: new Date("2026-09-24T23:59:00Z"),
			}),
		).toEqual({ fromSeconds: 1_789_344_000, toSeconds: 1_790_294_340 })
	})

	test("an extension that is shorter than the scheduled close does not shrink it", () => {
		expect(
			phaseWeekWindowSeconds(settings, Theme.PCB, Phase.DESIGN, {
				projectUntil: new Date("2026-09-15T23:59:00Z"),
			}),
		).toEqual({ fromSeconds: 1_789_344_000, toSeconds: 1_789_948_740 })
	})

	test("the latest of the three extensions wins", () => {
		expect(
			phaseWeekWindowSeconds(settings, Theme.PCB, Phase.DESIGN, {
				projectUntil: new Date("2026-09-24T23:59:00Z"),
				userUntil: new Date("2026-09-22T23:59:00Z"),
				weekUntil: new Date("2026-09-21T23:59:00Z"),
			}),
		).toEqual({ fromSeconds: 1_789_344_000, toSeconds: 1_790_294_340 })
	})
})
