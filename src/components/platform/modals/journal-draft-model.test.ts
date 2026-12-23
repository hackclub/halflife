import { describe, expect, test } from "bun:test"
import type { JournalDraft } from "./checkpoint-shared"
import { clipHours, draftClipsSettled, draftDay, hoursBesideClips } from "./journal-draft-model"

const fiveHours = { durationSeconds: 5 * 3600 }
const draft: JournalDraft = { body: "words", hoursText: "2", picked: [], tab: "journal" }

describe("hoursBesideClips", () => {
	test("leaves only what the timelapses do not cover", () => {
		expect(hoursBesideClips(300, [fiveHours])).toBe("0")
		expect(hoursBesideClips(450, [fiveHours])).toBe("2.5")
		expect(hoursBesideClips(300, [])).toBe("5")
	})

	test("never goes below zero when the timelapses run past the saved total", () => {
		expect(hoursBesideClips(60, [fiveHours])).toBe("0")
		expect(clipHours([fiveHours, { durationSeconds: 1800 }])).toBe(5.5)
	})
})

describe("draftClipsSettled", () => {
	test("an emptied set is the maker's choice, and one saved before the clips loaded is not", () => {
		expect(draftClipsSettled({ ...draft, clipsSettled: true })).toBe(true)
		expect(draftClipsSettled({ ...draft, clipsSettled: false })).toBe(false)
	})

	test("an older draft counts only when it holds clips", () => {
		expect(draftClipsSettled(null)).toBe(false)
		expect(draftClipsSettled(draft)).toBe(false)
		expect(draftClipsSettled({ ...draft, pinned: ["clip-1"] })).toBe(true)
	})
})

describe("draftDay", () => {
	const week = { earliest: "2026-12-21", today: "2026-12-23" }

	test("restores the day the maker picked", () => {
		expect(draftDay({ workedOn: "2026-12-22" }, week.today, week)).toBe("2026-12-22")
	})

	test("falls back to the entry's own day when none was picked or it can no longer be used", () => {
		expect(draftDay(null, week.today, week)).toBe(week.today)
		expect(draftDay({}, "2026-12-21", week)).toBe("2026-12-21")
		expect(draftDay({ workedOn: "2026-12-20" }, week.today, week)).toBe(week.today)
		expect(draftDay({ workedOn: "2026-12-24" }, week.today, week)).toBe(week.today)
	})
})
