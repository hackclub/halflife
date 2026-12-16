import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
	clearSubmitDraft,
	readSubmitDraft,
	SUBMIT_DRAFT_FIELD_MAX,
	submitDraftHasContent,
	submitDraftKey,
	writeSubmitDraft,
} from "./submission-draft"

const g = globalThis as { localStorage?: unknown }
let previous: unknown

function fakeStorage() {
	const items = new Map<string, string>()
	return {
		getItem: (key: string) => items.get(key) ?? null,
		items,
		removeItem: (key: string) => void items.delete(key),
		setItem: (key: string, value: string) => void items.set(key, value),
	}
}

beforeEach(() => {
	previous = g.localStorage
})

afterEach(() => {
	g.localStorage = previous
})

describe("submission draft storage", () => {
	test("round-trips a draft for the current submission attempt", () => {
		g.localStorage = fakeStorage()
		writeSubmitDraft("w6-submit", {
			changesSinceLast: "",
			extraNotes: "note",
			failureHowToFix: "fix",
			failureWhatBroke: "broke",
			submissionsUsed: 0,
			works: "no",
		})
		expect(readSubmitDraft("w6-submit", 0)).toEqual({
			changesSinceLast: "",
			extraNotes: "note",
			failureHowToFix: "fix",
			failureWhatBroke: "broke",
			submissionsUsed: 0,
			works: "no",
		})
	})

	test("ignores a stale draft from an earlier submission attempt", () => {
		g.localStorage = fakeStorage()
		writeSubmitDraft("w6-submit", {
			changesSinceLast: "",
			extraNotes: "",
			failureHowToFix: "fix",
			failureWhatBroke: "broke",
			submissionsUsed: 0,
			works: "no",
		})
		expect(readSubmitDraft("w6-submit", 1)).toBeNull()
	})

	test("ignores malformed drafts and clears saved ones", () => {
		const storage = fakeStorage()
		g.localStorage = storage
		storage.setItem(submitDraftKey("w6-submit"), "{not json")
		expect(readSubmitDraft("w6-submit", 0)).toBeNull()

		writeSubmitDraft("w6-submit", {
			changesSinceLast: "",
			extraNotes: "",
			failureHowToFix: "fix",
			failureWhatBroke: "broke",
			submissionsUsed: 0,
			works: "no",
		})
		clearSubmitDraft("w6-submit")
		expect(readSubmitDraft("w6-submit", 0)).toBeNull()
	})

	test("clamps restored fields to the server limit", () => {
		g.localStorage = fakeStorage()
		const long = "a".repeat(SUBMIT_DRAFT_FIELD_MAX + 50)
		writeSubmitDraft("w6-submit", {
			changesSinceLast: "",
			extraNotes: "",
			failureHowToFix: long,
			failureWhatBroke: long,
			submissionsUsed: 0,
			works: "no",
		})
		const draft = readSubmitDraft("w6-submit", 0)
		expect(draft?.failureWhatBroke.length).toBe(SUBMIT_DRAFT_FIELD_MAX)
		expect(draft?.failureHowToFix.length).toBe(SUBMIT_DRAFT_FIELD_MAX)
	})

	test("only treats real content as a draft", () => {
		expect(
			submitDraftHasContent({
				changesSinceLast: "",
				extraNotes: "  ",
				failureHowToFix: "",
				failureWhatBroke: "",
				works: null,
			}),
		).toBe(false)
		expect(
			submitDraftHasContent({
				changesSinceLast: "",
				extraNotes: "",
				failureHowToFix: "",
				failureWhatBroke: "what happened",
				works: null,
			}),
		).toBe(true)
		expect(
			submitDraftHasContent({
				changesSinceLast: "",
				extraNotes: "",
				failureHowToFix: "",
				failureWhatBroke: "",
				works: "yes",
			}),
		).toBe(true)
	})
})
