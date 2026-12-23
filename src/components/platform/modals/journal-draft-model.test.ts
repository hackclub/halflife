import { describe, expect, test } from "bun:test"
import type { JournalDraft } from "./checkpoint-shared"
import { clipHours, draftClipsSettled, hoursBesideClips } from "./journal-draft-model"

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
