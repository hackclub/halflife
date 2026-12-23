import { describe, expect, test } from "bun:test"
import { draftIdFor, settleOldDrafts } from "./draft-scope"

const maker = (id: string, project = `${id}-pcb`, warmup = `${id}wu`) => ({
	projectIdByWeek: { 1: project },
	viewer: { id },
	warmups: { [warmup]: { closesAt: 0, offBookHours: 0, phase: "build" as const } },
})

function storageWith(entries: { [_: string]: string }) {
	const items = new Map(Object.entries(entries))
	return {
		getItem: (key: string) => items.get(key) ?? null,
		items,
		key: (index: number) => [...items.keys()][index] ?? null,
		get length() {
			return items.size
		},
		removeItem: (key: string) => void items.delete(key),
		setItem: (key: string, value: string) => void items.set(key, value),
	}
}

describe("draftIdFor", () => {
	test("differs by maker and by project, for the same checkpoint", () => {
		const id = draftIdFor(maker("a"), "w1-entry-1")
		expect(id).toBe("a:a-pcb:w1-entry-1")
		expect(draftIdFor(maker("b"), "w1-entry-1")).not.toBe(id)
		expect(draftIdFor(maker("a", "remade"), "w1-entry-1")).not.toBe(id)
	})

	test("a build week uses its design week's project, and a warm-up its own", () => {
		expect(draftIdFor(maker("a"), "w6-submit")).toBe("a:a-pcb:w6-submit")
		expect(draftIdFor(maker("a"), "wu-abc-submit")).toBe("a:abc:wu-abc-submit")
		expect(draftIdFor(maker("a"), "w2-reel-idea")).toBe("a:none:w2-reel-idea")
	})
})

describe("settleOldDrafts", () => {
	test("moves a draft holding the maker's own upload, and one on their own warm-up", () => {
		const reel = `{"clip":"posts/a/1.mp4"}`
		const storage = storageWith({
			"halflife.journal-autosave.wu-awu-entry-1": `{"body":"words"}`,
			"halflife.reel-draft.w1-reel-idea": reel,
		})
		settleOldDrafts(storage, maker("a"))
		expect(Object.fromEntries(storage.items)).toEqual({
			"halflife.journal-autosave.a:awu:wu-awu-entry-1": `{"body":"words"}`,
			"halflife.reel-draft.a:a-pcb:w1-reel-idea": reel,
		})
	})

	test("leaves a draft that is provably someone else's for them", () => {
		const entries = {
			"halflife.journal-autosave.wu-bwu-entry-1": `{"body":"words"}`,
			"halflife.reel-draft.w1-reel-idea": `{"clip":"posts/b/1.mp4"}`,
		}
		const storage = storageWith(entries)
		settleOldDrafts(storage, maker("a"))
		expect(Object.fromEntries(storage.items)).toEqual(entries)
	})

	test("clears a draft nobody can be named for, and touches nothing else", () => {
		const kept = { "halflife.journal-autosave.a:a-pcb:w1-entry-1": "{}", "halflife.reels": "{}" }
		const storage = storageWith({
			...kept,
			"halflife.journal-autosave.w1-entry-1": `{"body":"words"}`,
			"halflife.submit-autosave.w6-submit": `{"works":"no"}`,
		})
		settleOldDrafts(storage, maker("a"))
		expect(Object.fromEntries(storage.items)).toEqual(kept)
	})
})
